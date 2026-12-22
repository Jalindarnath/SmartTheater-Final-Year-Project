"""Comprehensive backend tests covering PostgreSQL config, Alembic, models, bcrypt, SRS roles, and seed."""

import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import inspect

from app.core.config import validate_database_url
from app.core.security import hash_password, verify_password
from app.db.seed import seed
from app.models.booking import (
    Booking,
    BookingStatus,
    DiscountCode,
    Payment,
    PaymentStatus,
    RefundRequest,
    RefundStatus,
)
from app.models.movie import Movie, MovieEmbedding
from app.models.support_ticket import (
    FeedbackLog,
    PredictionLog,
    RuleDecisionLog,
    SupportTicket,
    TicketTransition,
)
from app.models.theater import Show, ShowSeat
from app.models.user import User, UserRole

BACKEND_DIR = Path(__file__).resolve().parent.parent


def test_database_url_rejects_sqlite_outside_tests():
    with pytest.raises(ValueError, match="SQLite is only allowed"):
        validate_database_url("sqlite:///./smarttheater.db", testing=False)
    assert validate_database_url("postgresql://postgres:postgres@localhost:5432/smarttheater", testing=False).startswith(
        "postgresql://"
    )
    assert validate_database_url("sqlite:///./test.db", testing=True).startswith("sqlite://")


def test_bcrypt_cost_12_hashing_and_verification():
    hashed = hash_password("SecurePass@123")
    assert hashed.startswith("$2b$12$")
    assert verify_password("SecurePass@123", hashed) is True
    assert verify_password("WrongPass", hashed) is False
    assert verify_password("", hashed) is False


def test_srs_roles_and_seed_idempotency(db_session):
    seed(db_session=db_session)
    first_counts = {
        "users": db_session.query(User).count(),
        "movies": db_session.query(Movie).count(),
        "embeddings": db_session.query(MovieEmbedding).count(),
        "shows": db_session.query(Show).count(),
        "show_seats": db_session.query(ShowSeat).count(),
        "discounts": db_session.query(DiscountCode).count(),
        "tickets": db_session.query(SupportTicket).count(),
    }

    # Run seed a second time — counts must remain identical
    seed(db_session=db_session)
    second_counts = {
        "users": db_session.query(User).count(),
        "movies": db_session.query(Movie).count(),
        "embeddings": db_session.query(MovieEmbedding).count(),
        "shows": db_session.query(Show).count(),
        "show_seats": db_session.query(ShowSeat).count(),
        "discounts": db_session.query(DiscountCode).count(),
        "tickets": db_session.query(SupportTicket).count(),
    }
    assert first_counts == second_counts

    # Exactly 1 admin, 1 support_staff, 2 customers
    assert db_session.query(User).filter(User.role == UserRole.admin).count() == 1
    assert db_session.query(User).filter(User.role == UserRole.support_staff).count() == 1
    assert db_session.query(User).filter(User.role == UserRole.customer).count() == 2

    # All 4 movies exist, have embeddings, and have upcoming shows in next 7 days
    now = datetime.now(timezone.utc)
    horizon = now + timedelta(days=7, minutes=5)
    movies = db_session.query(Movie).all()
    titles = {m.title for m in movies}
    assert {"Avengers: Endgame", "Spider-Man: No Way Home", "Doctor Strange in the Multiverse of Madness", "Guardians of the Galaxy Vol. 3"} == titles

    for movie in movies:
        assert movie.embedding is not None
        shows = db_session.query(Show).filter(Show.movie_id == movie.id).all()
        assert len(shows) > 0, f"No shows seeded for {movie.title}"
        for show in shows:
            dt = show.show_datetime if show.show_datetime.tzinfo else show.show_datetime.replace(tzinfo=timezone.utc)
            assert now < dt <= horizon
            expected_seat_count = show.screen.total_rows * show.screen.total_cols
            actual_seat_count = db_session.query(ShowSeat).filter(ShowSeat.show_id == show.id).count()
            assert actual_seat_count == expected_seat_count


def test_show_seat_has_no_locked_until_column(db_session):
    assert not hasattr(ShowSeat, "locked_until")
    cols = {c["name"] for c in inspect(db_session.bind).get_columns("show_seats")}
    assert "locked_until" not in cols


def test_append_only_logs_reject_updates_and_deletes(seeded_db):
    pred = seeded_db.query(PredictionLog).first()
    assert pred is not None
    pred.confidence = 0.1
    with pytest.raises(ValueError, match="append-only"):
        seeded_db.flush()
    seeded_db.rollback()

    rule_log = seeded_db.query(RuleDecisionLog).first()
    assert rule_log is not None
    seeded_db.delete(rule_log)
    with pytest.raises(ValueError, match="append-only"):
        seeded_db.flush()
    seeded_db.rollback()


def test_booking_payment_discount_and_refund_flow(client, seeded_db):
    login_res = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Find Doctor Strange in the Multiverse of Madness shows
    movies = client.get("/api/movies").json()
    kyoto = next(m for m in movies if m["title"] == "Doctor Strange in the Multiverse of Madness")
    shows = client.get(f"/api/movies/{kyoto['id']}/shows").json()
    assert len(shows) > 0
    show_id = shows[-1]["id"]

    seats = client.get(f"/api/shows/{show_id}/seats").json()
    avail_ids = [s["id"] for s in seats if s["status"] == "Available"][:2]
    assert len(avail_ids) == 2

    # Acquire Redis locks first (Phase B4 requires live locks for booking)
    lock_res = client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=headers,
        json={"seat_ids": avail_ids},
    )
    assert lock_res.status_code == 200

    # Create Pending booking with SMART50 discount
    book_res = client.post(
        "/api/bookings",
        headers=headers,
        json={
            "show_id": show_id,
            "seat_ids": avail_ids,
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
            "payment_method": "upi",
            "upi_id": "arjun.shah@okhdfcbank",
            "discount_code": "SMART50",
        },
    )
    assert book_res.status_code == 201
    booking = book_res.json()
    assert booking["status"] == BookingStatus.pending.value
    assert booking["discount_amount"] == 50.0

    # Pay -> Confirmed & Razorpay fields set
    pay_res = client.post(
        f"/api/bookings/{booking['id']}/pay",
        headers=headers,
        json={"booking_id": booking["id"], "simulate_outcome": "success"},
    )
    assert pay_res.status_code == 200
    assert pay_res.json()["status"] == BookingStatus.confirmed.value

    payment = seeded_db.query(Payment).filter(Payment.booking_id == booking["id"]).first()
    assert payment.status == PaymentStatus.success
    assert payment.razorpay_order_id.startswith("order_")
    assert payment.razorpay_payment_id.startswith("pay_")
    assert payment.signature_verified is True

    # Cancel -> Cancelled + Pending RefundRequest
    cancel_res = client.post(f"/api/bookings/{booking['id']}/cancel", headers=headers)
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == BookingStatus.cancelled.value

    refund = seeded_db.query(RefundRequest).filter(RefundRequest.booking_id == booking["id"]).first()
    assert refund is not None
    assert refund.status == RefundStatus.pending
    assert refund.approved_by is None


def test_support_ticket_triage_transitions_and_feedback_log(client, seeded_db):
    cust_login = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()
    staff_login = client.post(
        "/api/auth/login",
        json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"},
    ).json()
    assert staff_login["role"] == "Support Staff"

    # Submit ticket
    sub_res = client.post(
        "/api/support-tickets",
        headers={"Authorization": f"Bearer {cust_login['access_token']}"},
        json={
            "subject": "Double UPI deduction",
            "description": "My UPI arjun.shah@okhdfcbank was debited ₹687.20 twice for ST-261016-0842. Call +91 9876543210.",
            "related_booking_ref": "ST-261016-0842",
        },
    )
    assert sub_res.status_code == 201
    ticket = sub_res.json()
    assert ticket["sla_due_at"] is not None
    assert "[PHONE]" in ticket["masked_text"]
    assert ticket["booking_id"] is not None
    assert len(ticket["transitions"]) == 4
    assert [t["to_status"] for t in ticket["transitions"]] == [
        "Submitted",
        "PII_Sanitized",
        "Classified",
        "Auto_Routed",
    ]

    # Customer cannot access staff queue
    forbidden = client.get(
        "/api/support-tickets/staff/all",
        headers={"Authorization": f"Bearer {cust_login['access_token']}"},
    )
    assert forbidden.status_code == 403

    # Support staff updates status + overrides category -> logs TicketTransition + FeedbackLog
    patch_res = client.patch(
        f"/api/support-tickets/{ticket['id']}",
        headers={"Authorization": f"Bearer {staff_login['access_token']}"},
        json={
            "status": "In_Progress",
            "confirmed_category": "Refund",
            "note": "Verified duplicate charge, moving to refund.",
        },
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["status"] == "In_Progress"
    assert updated["confirmed_category"] == "Refund"
    assert len(updated["transitions"]) == 5

    fb = seeded_db.query(FeedbackLog).filter(FeedbackLog.ticket_id == ticket["id"]).first()
    assert fb is not None
    assert fb.corrected_category == "Refund"
    assert fb.masked_text is not None

    # Analytics endpoint accessible by support_staff & admin
    analytics_res = client.get(
        "/api/admin/analytics",
        headers={"Authorization": f"Bearer {staff_login['access_token']}"},
    )
    assert analytics_res.status_code == 200


def test_redis_seat_lock_and_conflict(client):
    c1 = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]
    c2 = client.post(
        "/api/auth/login",
        json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]

    movies = client.get("/api/movies").json()
    wild = next(m for m in movies if m["title"] == "Guardians of the Galaxy Vol. 3")
    show_id = client.get(f"/api/movies/{wild['id']}/shows").json()[0]["id"]
    seats = client.get(f"/api/shows/{show_id}/seats").json()
    target_seat = next(s["id"] for s in seats if s["status"] == "Available")

    # Customer 1 locks seat
    lock_res = client.post(
        f"/api/shows/{show_id}/seats/lock",
        headers={"Authorization": f"Bearer {c1}"},
        json={"seat_ids": [target_seat]},
    )
    assert lock_res.status_code == 200
    assert lock_res.json()["status"] == "Locked_Temporary"

    # Seat shows as Locked_Temporary in seat map
    updated_seats = client.get(f"/api/shows/{show_id}/seats").json()
    assert next(s for s in updated_seats if s["id"] == target_seat)["status"] == "Locked_Temporary"

    # Customer 2 gets 409 Conflict trying to lock or book the same seat
    conflict_lock = client.post(
        f"/api/shows/{show_id}/seats/lock",
        headers={"Authorization": f"Bearer {c2}"},
        json={"seat_ids": [target_seat]},
    )
    assert conflict_lock.status_code == 409

    # Customer 1 unlocks -> seat returns to Available
    unlock_res = client.post(
        f"/api/shows/{show_id}/seats/unlock",
        headers={"Authorization": f"Bearer {c1}"},
        json={"seat_ids": [target_seat]},
    )
    assert unlock_res.status_code == 200
    after_seats = client.get(f"/api/shows/{show_id}/seats").json()
    assert next(s for s in after_seats if s["id"] == target_seat)["status"] == "Available"


def test_phase_a1_health_errors_request_id_and_pagination(client):
    assert not (BACKEND_DIR / "app" / "repositories").exists()

    health = client.get("/api/health", headers={"X-Request-ID": "req-test-123"})
    assert health.status_code == 200
    assert health.headers["X-Request-ID"] == "req-test-123"
    hjson = health.json()
    assert hjson["database"]["status"] == "connected"
    assert hjson["redis"]["status"] == "connected"
    assert "loaded" in hjson["ml_model"]
    assert isinstance(hjson["gemini_configured"], bool)

    # Uniform error envelope on 404
    err_res = client.get("/api/movies/nonexistent-id")
    assert err_res.status_code == 404
    assert "X-Request-ID" in err_res.headers
    err_body = err_res.json()
    assert set(err_body.keys()) == {"error"}
    assert err_body["error"]["code"] == "NOT_FOUND"
    assert "message" in err_body["error"]

    # Pagination on /api/movies
    paged = client.get("/api/movies?page=1&page_size=2")
    assert paged.status_code == 200
    assert len(paged.json()) == 2
    assert paged.headers["X-Total-Count"] == "4"
    assert paged.headers["X-Page"] == "1"
    assert paged.headers["X-Page-Size"] == "2"


def test_phase_a2_token_user_and_legacy_sha256_migration(client, seeded_db):
    # Insert a user with a legacy $5$ sha256_crypt hash
    legacy_hash = "$5$rounds=5000$testsalt$fni7IuOETHUYerZY4lpX8LtJmIUuxO4KGXSPl9M6ae4"
    legacy_user = User(
        full_name="Legacy User",
        email="legacy@smarttheater.in",
        hashed_password=legacy_hash,
        role=UserRole.customer,
        is_active=True,
    )
    seeded_db.add(legacy_user)
    seeded_db.commit()

    res = client.post(
        "/api/auth/login",
        json={"email": "legacy@smarttheater.in", "password": "Legacy@123"},
    )
    assert res.status_code == 200
    body = res.json()
    # Both flat fields and nested user object exist
    assert body["email"] == "legacy@smarttheater.in"
    assert body["role"] == "Customer"
    assert body["user"] == {
        "user_id": body["user_id"],
        "full_name": "Legacy User",
        "email": "legacy@smarttheater.in",
        "role": "Customer",
    }

    # Hash was upgraded to bcrypt cost 12
    seeded_db.refresh(legacy_user)
    assert legacy_user.hashed_password.startswith("$2b$12$")
    assert verify_password("Legacy@123", legacy_user.hashed_password)


def test_phase_a2_booking_uuid_validation_and_analytics_distinct_counts(client, seeded_db):
    cust_token = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]
    staff_token = client.post(
        "/api/auth/login",
        json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"},
    ).json()["access_token"]

    # Reject seat label "H7" (must be UUID)
    bad_booking = client.post(
        "/api/bookings",
        headers={"Authorization": f"Bearer {cust_token}"},
        json={
            "show_id": "11111111-1111-1111-1111-111111111111",
            "seat_ids": ["H7"],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
            "payment_method": "upi",
        },
    )
    assert bad_booking.status_code == 422

    # Seeded demo booking has 2 seats (H7, H8 at 320 each = 640 total) for Avengers: Endgame
    # Verify analytics counts 1 distinct booking (not 2) and 640.0 revenue (not 1280.0)
    dash = client.get(
        "/api/analytics/dashboard",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    admin_an = client.get(
        "/api/admin/analytics",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert dash.status_code == 200
    assert admin_an.status_code == 200
    assert dash.json() == admin_an.json()

    data = dash.json()
    assert data["total_bookings"] == 1
    assert data["net_revenue"] == 640.0
    orbit_stat = next(m for m in data["movie_stats"] if m["title"] == "Avengers: Endgame")
    assert orbit_stat["bookings"] == 1
    assert orbit_stat["net_revenue"] == 640.0
    assert data["ai_triage_insufficient_data"] is True
    assert data["ai_triage_accuracy"] == "insufficient data"

    # Support ticket list endpoints include activity history
    my_tickets = client.get(
        "/api/support-tickets",
        headers={"Authorization": f"Bearer {cust_token}"},
    )
    staff_tickets = client.get(
        "/api/support-tickets/staff/all",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert my_tickets.status_code == 200
    assert staff_tickets.status_code == 200
    assert len(staff_tickets.json()) >= 4
    assert isinstance(staff_tickets.json()[0]["activities"], list)
    assert len(staff_tickets.json()[0]["activities"]) >= 1


def test_phase_b1_logout_profile_lockout_reset_and_admin_staff(client, seeded_db, caplog):
    # 1. Login & PATCH /auth/me & logout revocation
    login_res = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    patch_me = client.patch("/api/auth/me", headers=headers, json={"full_name": "Arjun S."})
    assert patch_me.status_code == 200
    assert patch_me.json()["full_name"] == "Arjun S."

    logout_res = client.post("/api/auth/logout", headers=headers)
    assert logout_res.status_code == 200
    assert client.get("/api/auth/me", headers=headers).status_code == 401

    # 2. Temporary lockout after 5 failed logins
    for i in range(4):
        fail = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "WrongPassword"})
        assert fail.status_code == 401
    fifth = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "WrongPassword"})
    assert fifth.status_code == 423
    # Even valid password is blocked while locked
    locked_valid = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"})
    assert locked_valid.status_code == 423

    # 3. Forgot password & reset password unlocks account
    caplog.clear()
    with caplog.at_level("INFO"):
        forgot = client.post("/api/auth/forgot-password", json={"email": "rutuja.patil@gmail.com"})
    assert forgot.status_code == 200
    token_line = [rec.message for rec in caplog.records if "valid 30 min):" in rec.message][-1]
    reset_token = token_line.split("valid 30 min): ", 1)[1].strip()

    reset_res = client.post(
        "/api/auth/reset-password",
        json={"token": reset_token, "new_password": "NewDemo@1234"},
    )
    assert reset_res.status_code == 200
    # Reusing same reset token fails
    assert client.post(
        "/api/auth/reset-password",
        json={"token": reset_token, "new_password": "Another@1234"},
    ).status_code == 400
    # Login works with new password
    assert client.post(
        "/api/auth/login",
        json={"email": "rutuja.patil@gmail.com", "password": "NewDemo@1234"},
    ).status_code == 200

    # 4. Admin staff CRUD & RBAC
    staff_token = client.post(
        "/api/auth/login",
        json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"},
    ).json()["access_token"]
    admin_token = client.post(
        "/api/auth/login",
        json={"email": "prajakta.deshmukh@smarttheater.in", "password": "Admin@1234"},
    ).json()["access_token"]

    # Support Staff cannot access /admin/staff
    assert client.get("/api/admin/staff", headers={"Authorization": f"Bearer {staff_token}"}).status_code == 403

    # Administrator creates a Support Staff user
    created = client.post(
        "/api/admin/staff",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "full_name": "Karan Rao",
            "email": "karan.rao@smarttheater.in",
            "mobile": "+919900112233",
            "password": "Staff@9876",
            "role": "Support Staff",
        },
    )
    assert created.status_code == 201
    new_id = created.json()["id"]
    assert created.json()["role"] == "Support Staff"

    # Administrator updates role & deactivates user
    updated = client.patch(
        f"/api/admin/staff/{new_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"role": "Administrator", "is_active": False},
    )
    assert updated.status_code == 200
    assert updated.json()["role"] == "Administrator"
    assert updated.json()["is_active"] is False

    # Deactivated user cannot log in
    assert client.post(
        "/api/auth/login",
        json={"email": "karan.rao@smarttheater.in", "password": "Staff@9876"},
    ).status_code == 401

    # Customer isolation on bookings & tickets
    arjun_token = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]
    riya_token = client.post(
        "/api/auth/login",
        json={"email": "rutuja.patil@gmail.com", "password": "NewDemo@1234"},
    ).json()["access_token"]
    arjun_bookings = client.get("/api/bookings", headers={"Authorization": f"Bearer {arjun_token}"}).json()
    assert len(arjun_bookings) >= 1
    arjun_booking_id = arjun_bookings[0]["id"]
    assert client.get(
        f"/api/bookings/{arjun_booking_id}",
        headers={"Authorization": f"Bearer {riya_token}"},
    ).status_code == 404

    arjun_tickets = client.get("/api/support-tickets", headers={"Authorization": f"Bearer {arjun_token}"}).json()
    assert len(arjun_tickets) >= 1
    assert client.get(
        f"/api/support-tickets/{arjun_tickets[0]['id']}",
        headers={"Authorization": f"Bearer {riya_token}"},
    ).status_code == 403


def test_phase_b2_movies_semantic_screens_shows_block_and_discounts(client, seeded_db):
    from app.services import embedding_service

    admin_token = client.post(
        "/api/auth/login",
        json={"email": "prajakta.deshmukh@smarttheater.in", "password": "Admin@1234"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {admin_token}"}

    # 1. Public filters (q, language, screen, date)
    hi = client.get("/api/movies?language=Hindi").json()
    assert len(hi) == 1 and hi[0]["title"] == "Spider-Man: No Way Home"
    imax = client.get("/api/movies?screen=IMAX").json()
    assert any(m["title"] == "Avengers: Endgame" for m in imax)
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()
    by_date = client.get(f"/api/movies?date={tomorrow}").json()
    assert len(by_date) == 4

    # 2. Semantic search returns 503 when embedder is unavailable, while GET /movies works
    embedding_service.set_embedder(None)
    sem_503 = client.get("/api/movies/search/semantic?q=space+astronaut")
    assert sem_503.status_code == 503
    assert client.get("/api/movies").status_code == 200

    # With pluggable embedder, PII is masked before embedding and top-k scores return
    seen_texts = []

    def _mock_embed(clean_text: str) -> list[float]:
        seen_texts.append(clean_text)
        # Match dimensionality (384) and favor "space" query
        vec = [0.0] * 384
        vec[0] = 1.0 if "space" in clean_text.lower() or "orbit" in clean_text.lower() else 0.1
        vec[1] = 0.5
        return vec

    embedding_service.set_embedder(_mock_embed)
    try:
        new_movie = client.post(
            "/api/admin/movies",
            headers=headers,
            json={
                "title": "Deep Space Odyssey",
                "description": "Astronaut mission beyond Mars.",
                "genre": "Sci-fi",
                "language": "English",
                "duration_minutes": 120,
            },
        )
        assert new_movie.status_code == 201
        sem_ok = client.get("/api/movies/search/semantic?q=space+movie+arjun@gmail.com+9876543210&limit=2")
        assert sem_ok.status_code == 200
        assert len(sem_ok.json()) == 2
        assert "[EMAIL]" in seen_texts[-1]
        assert "[PHONE]" in seen_texts[-1]
        assert "arjun@gmail.com" not in seen_texts[-1]
    finally:
        embedding_service.set_embedder(None)

    # 3. Screen creation creates Seat rows; Show creation rejects overlaps and creates ShowSeat rows
    theaters = client.get("/api/admin/theaters", headers=headers).json()
    screen_res = client.post(
        "/api/admin/screens",
        headers=headers,
        json={
            "theater_id": theaters[0]["id"],
            "screen_number": 9,
            "screen_format": "IMAX 3D",
            "total_rows": 3,
            "total_cols": 4,
            "premium_rows": ["C"],
        },
    )
    assert screen_res.status_code == 201
    screen_id = screen_res.json()["id"]

    start_dt = datetime.now(timezone.utc) + timedelta(days=5, hours=2)
    movie_id = new_movie.json()["id"]
    sh1 = client.post(
        "/api/admin/shows",
        headers=headers,
        json={
            "movie_id": movie_id,
            "screen_id": screen_id,
            "show_datetime": start_dt.isoformat(),
            "standard_price": 250.0,
            "premium_price": 350.0,
        },
    )
    assert sh1.status_code == 201
    assert sh1.json()["available_seats"] == 12
    show_id = sh1.json()["id"]

    # Overlapping show (30 min later while 120-min movie is playing) -> 409
    overlap = client.post(
        "/api/admin/shows",
        headers=headers,
        json={
            "movie_id": movie_id,
            "screen_id": screen_id,
            "show_datetime": (start_dt + timedelta(minutes=30)).isoformat(),
        },
    )
    assert overlap.status_code == 409

    # 4. Block & release ShowSeat (only Available <-> Maintenance_Blocked)
    seats = client.get(f"/api/shows/{show_id}/seats").json()
    seat_id = seats[0]["id"]
    blk = client.patch(f"/api/admin/shows/{show_id}/seats/{seat_id}/block", headers=headers)
    assert blk.status_code == 200 and blk.json()["status"] == "Maintenance_Blocked"
    # Blocking again fails with 409
    assert client.patch(f"/api/admin/shows/{show_id}/seats/{seat_id}/block", headers=headers).status_code == 409
    rel = client.patch(f"/api/admin/shows/{show_id}/seats/{seat_id}/release", headers=headers)
    assert rel.status_code == 200 and rel.json()["status"] == "Available"

    # 5. Discount code CRUD
    dc = client.post(
        "/api/admin/discount-codes",
        headers=headers,
        json={"code": "FESTIVE25", "discount_percent": 25.0, "max_discount": 150.0},
    )
    assert dc.status_code == 201 and dc.json()["code"] == "FESTIVE25"
    dc_id = dc.json()["id"]
    assert client.patch(f"/api/admin/discount-codes/{dc_id}", headers=headers, json={"is_active": False}).status_code == 200
    assert client.delete(f"/api/admin/discount-codes/{dc_id}", headers=headers).status_code == 200


def test_phase_b3_atomic_redis_locks_rollback_expiry_and_concurrency(client, seeded_db, fake_redis):
    from concurrent.futures import ThreadPoolExecutor
    from app.services import seat_lock_service

    c1 = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()
    c2 = client.post(
        "/api/auth/login",
        json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"},
    ).json()
    h1 = {"Authorization": f"Bearer {c1['access_token']}"}
    h2 = {"Authorization": f"Bearer {c2['access_token']}"}

    movies = client.get("/api/movies").json()
    kyoto = next(m for m in movies if m["title"] == "Doctor Strange in the Multiverse of Madness")
    show_id = client.get(f"/api/movies/{kyoto['id']}/shows").json()[0]["id"]
    seats = client.get(f"/api/shows/{show_id}/seats").json()
    s1, s2, s3 = seats[0], seats[1], seats[2]

    # 1. Key format lock:show:{show_id}:seat:{seat_no} & TTL 600
    lock_one = client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=h1,
        json={"seat_ids": [s2["id"]]},
    )
    assert lock_one.status_code == 200
    assert lock_one.json()["expires_at"] is not None
    expected_key = f"lock:show:{show_id}:seat:{s2['seat_label']}"
    assert fake_redis.get(expected_key) == c1["user_id"]
    assert 590 <= fake_redis.ttl(expected_key) <= 600

    # 2. All-or-nothing rollback: Customer 2 tries [s1, s2] -> 409, AND s1 is NOT left locked
    partial = client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=h2,
        json={"seat_ids": [s1["id"], s2["id"]]},
    )
    assert partial.status_code == 409
    assert s2["seat_label"] in partial.json()["error"]["details"]["unavailable_seats"]
    assert fake_redis.get(f"lock:show:{show_id}:seat:{s1['seat_label']}") is None

    # 3. Owner-only release: Customer 2 cannot unlock Customer 1's seat via DELETE
    client.request(
        "DELETE",
        f"/api/shows/{show_id}/seat-locks",
        headers=h2,
        json={"seat_ids": [s2["id"]]},
    )
    assert fake_redis.get(expected_key) == c1["user_id"]

    # Customer 1 unlocks via DELETE -> ShowSeat returns to Available
    rel = client.request(
        "DELETE",
        f"/api/shows/{show_id}/seat-locks",
        headers=h1,
        json={"seat_ids": [s2["id"]]},
    )
    assert rel.status_code == 200
    assert fake_redis.get(expected_key) is None
    assert next(s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["id"] == s2["id"])["status"] == "Available"

    # 4. Expiry reconciliation on read: simulate TTL expiry in Redis
    assert client.post(f"/api/shows/{show_id}/seat-locks", headers=h1, json={"seat_ids": [s3["id"]]}).status_code == 200
    fake_redis.delete(f"lock:show:{show_id}:seat:{s3['seat_label']}")
    seats_after_expiry = client.get(f"/api/shows/{show_id}/seats").json()
    assert next(s for s in seats_after_expiry if s["id"] == s3["id"])["status"] == "Available"

    # 5. Concurrency: 20 parallel lock attempts for same seat -> exactly 1 succeeds, 19 get 409
    # Test directly against atomic Redis service (shared SQLite session is single-threaded)
    def _attempt(idx: int):
        ok, _, _ = seat_lock_service.acquire_seat_locks(show_id, [s1["seat_label"]], owner_id=f"user-{idx}")
        return 200 if ok else 409

    with ThreadPoolExecutor(max_workers=20) as pool:
        statuses = list(pool.map(_attempt, range(20)))
    assert statuses.count(200) == 1
    assert statuses.count(409) == 19

    # 6. Redis unreachable -> 503 Service Unavailable (never falls back to DB-only)
    class _BrokenRedis:
        def ping(self):
            raise ConnectionError("Redis down")
        def set(self, *a, **kw):
            raise ConnectionError("Redis down")
        def scan_iter(self, *a, **kw):
            raise ConnectionError("Redis down")

    seat_lock_service.set_redis_client(_BrokenRedis())
    down_res = client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=h1,
        json={"seat_ids": [s2["id"]]},
    )
    assert down_res.status_code == 503


def test_phase_b4_razorpay_order_verify_webhook_ticket_late_payment_and_refund_approval(client, seeded_db, fake_redis):
    import hashlib
    import hmac
    import json
    from app.services import payment_service

    c1 = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()
    c2 = client.post(
        "/api/auth/login",
        json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"},
    ).json()
    staff = client.post(
        "/api/auth/login",
        json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"},
    ).json()
    h1 = {"Authorization": f"Bearer {c1['access_token']}"}
    h2 = {"Authorization": f"Bearer {c2['access_token']}"}
    hs = {"Authorization": f"Bearer {staff['access_token']}"}

    movies = client.get("/api/movies").json()
    wild = next(m for m in movies if m["title"] == "Guardians of the Galaxy Vol. 3")
    show_id = client.get(f"/api/movies/{wild['id']}/shows").json()[-1]["id"]
    seats = client.get(f"/api/shows/{show_id}/seats").json()
    s1, s2 = seats[0], seats[1]

    # 1. Booking without locks is rejected (409)
    no_lock = client.post(
        "/api/bookings",
        headers=h1,
        json={
            "show_id": show_id,
            "seat_ids": [s1["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
        },
    )
    assert no_lock.status_code == 409

    # 2. Lock -> Create Booking -> Payment Order -> Booking_Pending
    assert client.post(f"/api/shows/{show_id}/seat-locks", headers=h1, json={"seat_ids": [s1["id"]]}).status_code == 200
    bk = client.post(
        "/api/bookings",
        headers=h1,
        json={
            "show_id": show_id,
            "seat_ids": [s1["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
        },
    ).json()
    order = client.post(f"/api/bookings/{bk['id']}/payment-order", headers=h1)
    assert order.status_code == 200
    order_id = order.json()["razorpay_order_id"]
    assert next(s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["id"] == s1["id"])["status"] == "Booking_Pending"

    # 3. Invalid signature rejected (400)
    bad_verify = client.post(
        "/api/payments/verify",
        headers=h1,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": "pay_test_001",
            "razorpay_signature": "bad_sig",
        },
    )
    assert bad_verify.status_code == 400

    # 4. Valid HMAC signature confirms booking, sets Booked, releases Redis lock, enables e-ticket
    secret = payment_service.get_key_secret()
    pay_id = "pay_test_valid_001"
    sig = hmac.new(secret.encode(), f"{order_id}|{pay_id}".encode(), hashlib.sha256).hexdigest()
    good_verify = client.post(
        "/api/payments/verify",
        headers=h1,
        json={
            "razorpay_order_id": order_id,
            "razorpay_payment_id": pay_id,
            "razorpay_signature": sig,
        },
    )
    assert good_verify.status_code == 200
    assert good_verify.json()["status"] == "Confirmed"
    assert fake_redis.get(f"lock:show:{show_id}:seat:{s1['seat_label']}") is None

    ticket = client.get(f"/api/bookings/{bk['id']}/ticket", headers=h1)
    assert ticket.status_code == 200
    assert ticket.json()["reference"] == bk["reference"]
    assert "<svg" in ticket.json()["qr_svg"]

    # 5. Webhook idempotency: duplicate payment.captured returns already_processed
    wh_payload = json.dumps({
        "event": "payment.captured",
        "payload": {"payment": {"entity": {"id": pay_id, "order_id": order_id}}},
    }).encode()
    wh_sig = hmac.new(payment_service.get_webhook_secret().encode(), wh_payload, hashlib.sha256).hexdigest()
    wh_res = client.post("/api/payments/webhook", content=wh_payload, headers={"X-Razorpay-Signature": wh_sig})
    assert wh_res.status_code == 200 and wh_res.json()["status"] == "already_processed"

    # 6. Cancel creates Pending RefundRequest (not auto-refunded), staff approves -> Refunded
    assert client.post(f"/api/bookings/{bk['id']}/cancel", headers=h1).status_code == 200
    refunds = client.get("/api/refund-requests?status=Pending", headers=hs).json()
    rr = next(r for r in refunds if r["booking_id"] == bk["id"])
    approved = client.patch(
        f"/api/refund-requests/{rr['id']}",
        headers=hs,
        json={"action": "approve", "note": "Approved after cancellation"},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "Approved"
    assert approved.json()["approved_by"] == staff["user_id"]
    assert approved.json()["razorpay_refund_id"].startswith("rfnd_mock_")

    # 7. Late payment after expiry when seat was taken -> flagged RefundRequest
    assert client.post(f"/api/shows/{show_id}/seat-locks", headers=h1, json={"seat_ids": [s2["id"]]}).status_code == 200
    bk2 = client.post(
        "/api/bookings",
        headers=h1,
        json={
            "show_id": show_id,
            "seat_ids": [s2["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
        },
    ).json()
    order2 = client.post(f"/api/bookings/{bk2['id']}/payment-order", headers=h1).json()["razorpay_order_id"]

    # Simulate lock expiry and Customer 2 claiming s2
    fake_redis.delete(f"lock:show:{show_id}:seat:{s2['seat_label']}")
    assert client.post(f"/api/shows/{show_id}/seat-locks", headers=h2, json={"seat_ids": [s2["id"]]}).status_code == 200

    late_pay_id = "pay_late_002"
    late_sig = hmac.new(secret.encode(), f"{order2}|{late_pay_id}".encode(), hashlib.sha256).hexdigest()
    late_res = client.post(
        "/api/payments/verify",
        headers=h1,
        json={"razorpay_order_id": order2, "razorpay_payment_id": late_pay_id, "razorpay_signature": late_sig},
    )
    assert late_res.status_code == 200
    assert late_res.json()["flagged_for_refund_review"] is True
    late_rr = seeded_db.query(RefundRequest).filter(RefundRequest.booking_id == bk2["id"]).first()
    assert late_rr is not None and late_rr.flagged_for_review is True and late_rr.status == RefundStatus.pending


def test_alembic_sqlite_upgrade_and_postgres_sql_generation(tmp_path):
    # 1. Run Alembic upgrade head on temporary SQLite DB (test-only)
    sqlite_db = tmp_path / "alembic_check.db"
    env = os.environ.copy()
    env["TESTING"] = "true"
    env["DATABASE_URL"] = f"sqlite:///{sqlite_db}"
    res_sqlite = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "0001_initial_schema" in res_sqlite.stderr + res_sqlite.stdout

    # 2. Generate offline SQL for PostgreSQL + pgvector
    env_pg = os.environ.copy()
    env_pg["TESTING"] = "false"
    env_pg["DATABASE_URL"] = "postgresql://postgres:postgres@localhost:5432/smarttheater"
    res_pg = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head", "--sql"],
        cwd=str(BACKEND_DIR),
        env=env_pg,
        capture_output=True,
        text=True,
        check=True,
    )
    ddl = res_pg.stdout
    assert "CREATE EXTENSION IF NOT EXISTS vector" in ddl
    assert "CREATE TABLE movie_embeddings" in ddl
    assert "VECTOR(384)" in ddl.upper()
    assert "CREATE TABLE refund_requests" in ddl
    assert "CREATE TABLE discount_codes" in ddl
    assert "CREATE TABLE prediction_logs" in ddl
    assert "CREATE TABLE rule_decision_logs" in ddl
    assert "CREATE TABLE feedback_logs" in ddl
    show_seats_ddl = ddl.split("CREATE TABLE show_seats", 1)[1].split(");", 1)[0]
    assert "locked_until" not in show_seats_ddl
    assert "ALTER TABLE users ADD COLUMN locked_until" in ddl


def test_phase_b5_preprocessing_pii_and_idempotency(client):
    from app.tickets.preprocessing import run as preprocess_run

    sample = (
        "Email me at test.user@gmail.com or +91 9876543210, card 4111 1111 1111 1111 "
        "and UPI rahul@okaxis for ST-261016-0842! Plz refunddd Rs 650!!"
    )
    res = client.post(
        "/api/support-tickets/preprocess",
        json={"subject": "Urgent refund", "description": sample},
    )
    assert res.status_code == 200
    body = res.json()
    assert "[EMAIL]" in body["masked_text"]
    assert "[PHONE]" in body["masked_text"]
    assert "[CARD]" in body["masked_text"]
    assert "[UPI]" in body["masked_text"]
    assert "[BOOKING_ID]" in body["preprocessed_text"]
    assert "[AMOUNT]" in body["preprocessed_text"]
    assert len(body["steps"]) == 9

    # Deterministic idempotency on already-preprocessed output
    once = preprocess_run(sample, subject="Urgent refund")
    twice = preprocess_run(once)
    assert twice == once


def test_phase_b5_safety_rules_csv_and_confidence_boundary():
    import csv
    from datetime import datetime, timedelta, timezone
    from app.tickets.rules import check_safety_critical, evaluate_ticket_rules

    csv_path = BACKEND_DIR / "app" / "ml" / "data" / "safety_rule_test_cases.csv"
    with open(csv_path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    tp = fp = fn = tn = 0
    for row in rows:
        expected = str(row["is_safety_critical"]).lower() == "true"
        got, _ = check_safety_critical(row["text"])
        if expected and got:
            tp += 1
        elif expected and not got:
            fn += 1
        elif not expected and got:
            fp += 1
        else:
            tn += 1

    recall = tp / (tp + fn)
    fp_rate = fp / (fp + tn)
    assert recall >= 0.95, f"Safety recall {recall:.4f} below 0.95 (FN={fn})"
    assert fp_rate < 0.10, f"Safety FP rate {fp_rate:.4f} >= 0.10 (FP={fp})"

    # Exact 0.75 vs 0.7499 boundary
    r_auto = evaluate_ticket_rules(raw_text="seat inquiry", predicted_category="Seating", confidence=0.75)
    assert r_auto["status"] == "Auto_Routed"
    assert r_auto["needs_staff_confirmation"] is False

    r_manual = evaluate_ticket_rules(raw_text="seat inquiry", predicted_category="Seating", confidence=0.7499)
    assert r_manual["status"] == "Manual_Triage"
    assert r_manual["needs_staff_confirmation"] is True

    # Safety beats confidence (even at 0.20 confidence -> Escalated, P1-CRITICAL, Theater Operations)
    r_safety = evaluate_ticket_rules(
        raw_text="Help! Sparks were coming out of the socket near row A1",
        predicted_category="Technical Issues",
        confidence=0.20,
    )
    assert r_safety["safety_critical"] is True
    assert r_safety["status"] == "Escalated"
    assert r_safety["priority"] == "P1-CRITICAL"
    assert r_safety["department"] == "Theater Operations"
    assert r_safety["sla_minutes"] == 5

    # Imminent show (<2h) bumps priority by 1 level capped at P2-HIGH
    now = datetime.now(timezone.utc)
    r_bump = evaluate_ticket_rules(
        raw_text="seat headrest loose",
        predicted_category="Seating",
        confidence=0.90,
        show_datetime=now + timedelta(minutes=45),
        now=now,
    )
    assert r_bump["priority"] == "P2-HIGH"  # P3-MEDIUM -> P2-HIGH


def test_phase_b5_state_machine_gemini_fallback_admin_ops_and_ws(client, seeded_db):
    from datetime import datetime, timedelta, timezone
    from starlette.websockets import WebSocketDisconnect
    from app.models.support_ticket import RulesConfigVersion, StaffNotification, SupportTicket, TicketStatus
    from app.tickets import classifier as ticket_classifier
    from app.tickets.enrichment import set_gemini_transport
    from app.tickets.rules import load_rules, save_rules
    from app.tickets.service import sweep_tickets_sla_and_autoclose

    c1 = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"}).json()
    c2 = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"}).json()
    staff = client.post("/api/auth/login", json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"}).json()
    admin = client.post("/api/auth/login", json={"email": "prajakta.deshmukh@smarttheater.in", "password": "Admin@1234"}).json()

    h1 = {"Authorization": f"Bearer {c1['access_token']}"}
    h2 = {"Authorization": f"Bearer {c2['access_token']}"}
    hs = {"Authorization": f"Bearer {staff['access_token']}"}
    ha = {"Authorization": f"Bearer {admin['access_token']}"}

    # 1. Customer cannot link ticket to another customer's booking (ST-261016-0842 belongs to Arjun)
    cross_bk = client.post(
        "/api/support-tickets",
        headers=h2,
        json={
            "subject": "Booking inquiry",
            "description": "Checking someone else booking ST-261016-0842 for seat details.",
            "related_booking_ref": "ST-261016-0842",
        },
    )
    assert cross_bk.status_code == 403

    # 2. Gemini timeout fallback (does NOT affect routing/priority/status)
    def _timeout_transport(_masked_text: str):
        raise TimeoutError("Gemini 3s timeout simulated")

    set_gemini_transport(_timeout_transport)
    try:
        t_fallback = client.post(
            "/api/support-tickets?debug=true",
            headers=h1,
            json={
                "subject": "Coupon code invalid",
                "description": "The promo discount code WELCOME20 failed to apply on checkout!",
            },
        )
        assert t_fallback.status_code == 201
        fb_json = t_fallback.json()
        assert fb_json["ai_enrichment_unavailable"] is True
        assert fb_json["status"] in ("Auto_Routed", "Manual_Triage")
        assert fb_json["debug_trace"] is not None
    finally:
        set_gemini_transport(None)

    # 3. Invalid transition returns 409; valid action workflow take -> resolve -> reopen -> resolve -> close succeeds
    tid = fb_json["id"]
    bad_close = client.patch(f"/api/support-tickets/{tid}/close", headers=hs, json={})
    assert bad_close.status_code == 409
    assert bad_close.json()["error"]["code"] == "INVALID_STATE_TRANSITION"

    if fb_json["status"] == "Manual_Triage":
        asgn = client.patch(
            f"/api/support-tickets/{tid}/assign-category",
            headers=hs,
            json={"category": "Discounts", "reason": "Confirmed promo coupon issue"},
        )
        assert asgn.status_code == 200
        assert asgn.json()["status"] == "Auto_Routed"

    assert client.patch(f"/api/support-tickets/{tid}/take", headers=hs, json={}).json()["status"] == "In_Progress"
    assert client.patch(
        f"/api/support-tickets/{tid}/resolve",
        headers=hs,
        json={"staff_response": "Issued manual discount credit."},
    ).json()["status"] == "Resolved"
    assert client.patch(f"/api/support-tickets/{tid}/reopen", headers=hs, json={}).json()["status"] == "In_Progress"
    assert client.patch(f"/api/support-tickets/{tid}/resolve", headers=hs, json={}).json()["status"] == "Resolved"
    assert client.patch(f"/api/support-tickets/{tid}/close", headers=hs, json={}).json()["status"] == "Closed"

    # 4. WebSocket rejects customer token, connects for Staff & pushes live escalation event
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/ws/staff/tickets?token={c1['access_token']}"):
            pass

    with client.websocket_connect(f"/api/ws/staff/tickets?token={staff['access_token']}") as ws:
        hello = ws.receive_json()
        assert hello["event"] == "connected"
        esc_res = client.post(
            "/api/support-tickets",
            headers=h1,
            json={
                "subject": "Fire alarm in hall",
                "description": "Help!! Fire alarm went off and smoke coming near Screen 2 exit blocked!",
            },
        )
        assert esc_res.status_code == 201
        esc = esc_res.json()
        assert esc["safety_critical"] is True
        assert esc["status"] == "Escalated"
        assert esc["priority"] == "P1-CRITICAL"
        assert esc["assigned_department"] == "Theater Operations"
        push = ws.receive_json()
        assert push["event"] == "ticket.safety_escalated"
        assert push["reference"] == esc["reference"]

    # Staff queue sorts P1-CRITICAL first
    queue = client.get("/api/support-tickets/staff/all", headers=hs).json()
    assert queue[0]["priority"] == "P1-CRITICAL"
    assert client.patch(f"/api/support-tickets/{esc['id']}/acknowledge", headers=hs, json={}).json()["status"] == "In_Progress"

    # SLA breach + auto-close sweep
    t_row = seeded_db.query(SupportTicket).filter(SupportTicket.id == esc["id"]).first()
    t_row.sla_due_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    closed_cand = seeded_db.query(SupportTicket).filter(SupportTicket.id == tid).first()
    closed_cand.status = TicketStatus.resolved
    closed_cand.resolved_at = datetime.now(timezone.utc) - timedelta(hours=100)
    seeded_db.commit()
    sweep_res = sweep_tickets_sla_and_autoclose(seeded_db)
    assert sweep_res["sla_breached"] >= 1
    assert sweep_res["auto_closed"] >= 1
    seeded_db.refresh(closed_cand)
    assert closed_cand.status == TicketStatus.closed
    seeded_db.refresh(t_row)
    assert t_row.sla_breached is True
    assert seeded_db.query(StaffNotification).filter(StaffNotification.ticket_id == esc["id"]).count() >= 1

    # 6. Admin ML Ops + feedback export + rules versioning + retrain promotion gate
    metrics_res = client.get("/api/admin/model/metrics", headers=ha)
    assert metrics_res.status_code == 200
    assert metrics_res.json()["model_loaded"] is True

    csv_exp = client.get("/api/admin/feedback/export?format=csv", headers=ha)
    assert csv_exp.status_code == 200 and "corrected_category" in csv_exp.text
    jsonl_exp = client.get("/api/admin/feedback/export?format=jsonl", headers=ha)
    assert jsonl_exp.status_code == 200

    orig_rules = load_rules().copy()
    try:
        upd_rules = client.put(
            "/api/admin/rules",
            headers=ha,
            json={"confidence_threshold": 0.78, "note": "Bump threshold for test"},
        )
        assert upd_rules.status_code == 200
        assert upd_rules.json()["rules"]["confidence_threshold"] == 0.78
        assert seeded_db.query(RulesConfigVersion).count() >= 1
    finally:
        save_rules({"confidence_threshold": orig_rules.get("confidence_threshold", 0.75)})

    retrain_res = client.post("/api/admin/model/retrain", headers=ha)
    assert retrain_res.status_code == 200
    assert "promoted" in retrain_res.json()
    assert ticket_classifier.is_model_loaded() is True

    # Promotion gate blocks worse accuracy model
    cur_meta_path = ticket_classifier.CURRENT_SYMLINK_META
    saved_meta = cur_meta_path.read_text(encoding="utf-8")
    try:
        import json as _json
        fake_high = _json.loads(saved_meta)
        fake_high["accuracy"] = 0.9999
        cur_meta_path.write_text(_json.dumps(fake_high, indent=2), encoding="utf-8")
        gated = ticket_classifier.train_model(promote_if_better=True)
        assert gated["promoted"] is False
    finally:
        cur_meta_path.write_text(saved_meta, encoding="utf-8")
        ticket_classifier.load_model()


def test_phase_b6_analytics_revpas_routing_sla_trend_and_csv_export(client):
    from datetime import datetime, timedelta, timezone

    cust = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"}).json()
    staff = client.post("/api/auth/login", json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"}).json()
    hc = {"Authorization": f"Bearer {cust['access_token']}"}
    hs = {"Authorization": f"Bearer {staff['access_token']}"}

    # Customer blocked from analytics and CSV export
    assert client.get("/api/admin/analytics", headers=hc).status_code == 403
    assert client.get("/api/admin/analytics/export", headers=hc).status_code == 403

    today = datetime.now(timezone.utc).date()
    start_str = (today - timedelta(days=7)).isoformat()
    end_str = today.isoformat()

    res = client.get(f"/api/admin/analytics?start_date={start_str}&end_date={end_str}", headers=hs)
    assert res.status_code == 200
    body = res.json()
    assert body["revpas"] >= 0.0
    assert body["total_tickets"] >= 4
    assert "sla_compliance" in body and "compliance_rate_pct" in body["sla_compliance"]
    assert "routing_share" in body and "auto_routed_count" in body["routing_share"]
    assert "staff_correction_rate" in body
    assert isinstance(body["accuracy_trend"], list)

    cats = [c["category"] for c in body["ticket_volume_by_category"]]
    assert set(cats) == {"Booking", "Discounts", "Payment", "Refund", "Seating", "Technical Issues"}

    # Alias matches
    alias = client.get(f"/api/analytics/dashboard?start_date={start_str}&end_date={end_str}", headers=hs)
    assert alias.status_code == 200
    assert alias.json()["revpas"] == body["revpas"]

    # CSV export
    csv_res = client.get(f"/api/admin/analytics/export?start_date={start_str}&end_date={end_str}", headers=hs)
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    text_csv = csv_res.text
    assert "revpas" in text_csv
    assert "sla_compliance_pct" in text_csv
    for expected_cat in ("Booking", "Discounts", "Payment", "Refund", "Seating", "Technical Issues"):
        assert expected_cat in text_csv


def test_phase_10_readiness_encryption_privacy_rate_limit_and_prod_guards(client, seeded_db, fake_redis):
    from datetime import datetime, timedelta, timezone
    from app.core.config import Settings, validate_production_settings
    from app.models.support_ticket import SupportTicket
    from app.models.user import User
    from app.services import seat_lock_service
    from app.tickets.service import purge_expired_raw_ticket_text
    from app.utils.crypto import decrypt_text
    from app.utils.rate_limit import reset_rate_limits

    # 1. /api/ready returns 200 when DB + Redis + SVM are healthy, 503 when Redis fails
    assert client.get("/api/ready").status_code == 200

    class _DownRedis:
        def ping(self):
            raise ConnectionError("down")

    seat_lock_service.set_redis_client(_DownRedis())
    try:
        not_ready = client.get("/api/ready")
        assert not_ready.status_code == 503
        assert not_ready.json()["status"] == "not_ready"
    finally:
        seat_lock_service.set_redis_client(fake_redis)

    # 2. Raw ticket text is encrypted at rest and purged past retention
    login = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"}).json()
    hr = {"Authorization": f"Bearer {login['access_token']}"}
    t_res = client.post(
        "/api/support-tickets",
        headers=hr,
        json={
            "subject": "Encrypted raw text check",
            "description": "Contact riya.secret@gmail.com about voucher issue for tonight.",
        },
    )
    assert t_res.status_code == 201
    t_id = t_res.json()["id"]
    t_row = seeded_db.query(SupportTicket).filter(SupportTicket.id == t_id).first()
    assert t_row.raw_text is not None and t_row.raw_text.startswith("enc:v1:")
    assert "riya.secret@gmail.com" not in t_row.raw_text
    assert "riya.secret@gmail.com" in decrypt_text(t_row.raw_text)

    t_row.created_at = datetime.now(timezone.utc) - timedelta(days=120)
    seeded_db.commit()
    assert purge_expired_raw_ticket_text(seeded_db) >= 1
    seeded_db.refresh(t_row)
    assert t_row.raw_text is None

    # 3. GDPR export and anonymization (DELETE /auth/me)
    exp = client.get("/api/auth/me/export", headers=hr)
    assert exp.status_code == 200
    assert exp.json()["user"]["email"] == "rutuja.patil@gmail.com"
    assert len(exp.json()["support_tickets"]) >= 1

    deleted = client.delete("/api/auth/me", headers=hr)
    assert deleted.status_code == 200
    assert client.get("/api/auth/me", headers=hr).status_code == 401
    u_row = seeded_db.query(User).filter(User.id == login["user_id"]).first()
    assert u_row.is_active is False and u_row.email.endswith("@anonymized.local")

    # 4. Production startup validation rejects insecure dev defaults
    bad_cfg = Settings()
    bad_cfg.ENV = "production"
    bad_cfg.TESTING = False
    bad_cfg.SECRET_KEY = "smarttheater-dev-secret-key-change-in-production"
    bad_cfg.TICKET_ENCRYPTION_KEY = ""
    with pytest.raises(RuntimeError):
        validate_production_settings(bad_cfg)

    # 5. Rate limiting triggers 429 RATE_LIMITED with Retry-After
    reset_rate_limits()
    from app.core.config import settings as live_settings
    orig_limit = live_settings.RATELIMIT_LOGIN_PER_MIN
    live_settings.RATELIMIT_LOGIN_PER_MIN = 3
    try:
        for _ in range(3):
            client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"})
        limited = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"})
        assert limited.status_code == 429
        assert limited.json()["error"]["code"] == "RATE_LIMITED"
        assert "Retry-After" in limited.headers
    finally:
        live_settings.RATELIMIT_LOGIN_PER_MIN = orig_limit
        reset_rate_limits()


def test_postgres_booking_lifecycle_and_20_parallel_bookings(client, seeded_db):
    import hashlib
    import hmac
    from concurrent.futures import ThreadPoolExecutor
    from app.services import payment_service

    login = client.post(
        "/api/auth/login",
        json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
    ).json()
    headers = {"Authorization": f"Bearer {login['access_token']}"}

    movies = client.get("/api/movies").json()
    wild = next(m for m in movies if m["title"] == "Guardians of the Galaxy Vol. 3")
    shows = client.get(f"/api/movies/{wild['id']}/shows").json()
    show_id = shows[-1]["id"]
    seats = [s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["status"] == "Available"]
    s1, s2, s3 = seats[0], seats[1], seats[2]

    # 1. Lock -> Create Booking -> Payment Order -> Verify -> Ticket -> Cancel (on PostgreSQL)
    assert client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=headers,
        json={"seat_ids": [s1["id"], s2["id"]]},
    ).status_code == 200

    bk_res = client.post(
        "/api/bookings",
        headers=headers,
        json={
            "show_id": show_id,
            "seat_ids": [s1["id"], s2["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
            "payment_method": "upi",
        },
    )
    assert bk_res.status_code == 201
    bk = bk_res.json()

    order = client.post(f"/api/bookings/{bk['id']}/payment-order", headers=headers)
    assert order.status_code == 200
    oid = order.json()["razorpay_order_id"]
    pid = "pay_pg_lifecycle_001"
    secret = payment_service.get_key_secret()
    sig = hmac.new(secret.encode(), f"{oid}|{pid}".encode(), hashlib.sha256).hexdigest()

    ver = client.post(
        "/api/payments/verify",
        headers=headers,
        json={"razorpay_order_id": oid, "razorpay_payment_id": pid, "razorpay_signature": sig},
    )
    assert ver.status_code == 200 and ver.json()["status"] == "Confirmed"

    tkt = client.get(f"/api/bookings/{bk['id']}/ticket", headers=headers)
    assert tkt.status_code == 200 and "<svg" in tkt.json()["qr_svg"]

    can = client.post(f"/api/bookings/{bk['id']}/cancel", headers=headers)
    assert can.status_code == 200 and can.json()["status"] == "Cancelled"

    # 2. 20 parallel booking attempts for the same locked seat -> exactly 1 success (201), 19 conflicts (409)
    assert client.post(
        f"/api/shows/{show_id}/seat-locks",
        headers=headers,
        json={"seat_ids": [s3["id"]]},
    ).status_code == 200

    def _book(_idx: int) -> int:
        res = client.post(
            "/api/bookings",
            headers=headers,
            json={
                "show_id": show_id,
                "seat_ids": [s3["id"]],
                "contact_email": "siddharth.joshi@gmail.com",
                "contact_mobile": "+919876543210",
                "payment_method": "upi",
            },
        )
        return res.status_code

    with ThreadPoolExecutor(max_workers=20) as pool:
        statuses = list(pool.map(_book, range(20)))
    assert statuses.count(201) == 1, f"Expected 1 created booking, got {statuses}"
    assert statuses.count(409) == 19, f"Expected 19 conflicts, got {statuses}"


def test_logging_request_id_filter_outside_request():
    import io
    import logging
    from app.utils.logging_config import RequestIDFilter, configure_logging

    configure_logging("text")
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.addFilter(RequestIDFilter())
    handler.setFormatter(logging.Formatter("%(levelname)s [req=%(request_id)s] %(name)s: %(message)s"))

    sa_logger = logging.getLogger("sqlalchemy.engine.Engine.test_probe")
    sa_logger.setLevel(logging.INFO)
    sa_logger.addHandler(handler)
    try:
        # Outside any HTTP request context -> request_id must be '-' and never raise KeyError
        sa_logger.info("Background sweep probe ROLLBACK")
        out = stream.getvalue()
        assert "[req=-]" in out
        assert "Background sweep probe ROLLBACK" in out
    finally:
        sa_logger.removeHandler(handler)


def test_real_uvicorn_websocket_staff_live_push(seeded_db, tmp_path):
    import json
    import socket
    import time
    import httpx
    from websockets.sync.client import connect as ws_connect

    # Pick an ephemeral localhost port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    env = os.environ.copy()
    env["TESTING"] = "true"
    log_file = open(tmp_path / "uvicorn_ws.log", "w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
        text=True,
    )
    base_url = f"http://127.0.0.1:{port}/api"
    try:
        # Wait for uvicorn to listen cleanly
        ready = False
        for _ in range(40):
            try:
                if httpx.get(f"{base_url}/health", timeout=1.0).status_code == 200:
                    ready = True
                    break
            except Exception:
                time.sleep(0.25)
        assert ready, "Uvicorn subprocess failed to start within 10s"

        staff_tok = httpx.post(
            f"{base_url}/auth/login",
            json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"},
            timeout=5.0,
        ).json()["access_token"]
        cust_tok = httpx.post(
            f"{base_url}/auth/login",
            json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
            timeout=5.0,
        ).json()["access_token"]

        with ws_connect(f"ws://127.0.0.1:{port}/api/ws/staff/tickets?token={staff_tok}", open_timeout=5) as ws:
            hello = json.loads(ws.recv(timeout=5))
            assert hello["event"] == "connected"

            r_norm = httpx.post(
                f"{base_url}/support-tickets",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={
                    "subject": "Uvicorn WS coupon check",
                    "description": "Promo code WELCOME20 discount failed on checkout.",
                },
                timeout=10.0,
            )
            assert r_norm.status_code == 201
            ev1 = json.loads(ws.recv(timeout=5))
            assert ev1["event"] == "ticket.created"
            assert ev1["reference"] == r_norm.json()["reference"]

            r_safe = httpx.post(
                f"{base_url}/support-tickets",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={
                    "subject": "Uvicorn WS safety emergency",
                    "description": "Help!! Sparks coming from socket and smoke near Screen 2 exit blocked!",
                },
                timeout=10.0,
            )
            assert r_safe.status_code == 201
            ev2 = json.loads(ws.recv(timeout=5))
            assert ev2["event"] == "ticket.safety_escalated"
            assert ev2["priority"] == "P1-CRITICAL"
            assert ev2["reference"] == r_safe.json()["reference"]
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        log_file.close()


def test_payment_modes_mock_pay_and_shows_date_filter(client):
    from datetime import datetime, timedelta, timezone
    from app.core.config import settings
    from app.services import payment_service

    cust = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"}).json()
    headers = {"Authorization": f"Bearer {cust['access_token']}"}

    movies = client.get("/api/movies").json()
    movie = movies[0]
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()

    # 1. Both ?date= and deprecated ?show_date= work identically on GET /movies/{id}/shows
    shows_by_date = client.get(f"/api/movies/{movie['id']}/shows?date={tomorrow}")
    shows_by_alias = client.get(f"/api/movies/{movie['id']}/shows?show_date={tomorrow}")
    assert shows_by_date.status_code == 200
    assert shows_by_alias.status_code == 200
    assert shows_by_date.json() == shows_by_alias.json()

    show_id = shows_by_date.json()[-1]["id"]
    seats = [s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["status"] == "Available"]
    s1, s2 = seats[0], seats[1]

    # 2. MOCK_PAYMENTS=true forces mock even when Razorpay keys are populated
    orig_mock = settings.MOCK_PAYMENTS
    orig_key_id = settings.RAZORPAY_KEY_ID
    orig_key_sec = settings.RAZORPAY_KEY_SECRET
    orig_env = settings.ENV
    try:
        settings.MOCK_PAYMENTS = True
        settings.RAZORPAY_KEY_ID = "rzp_test_forced_check"
        settings.RAZORPAY_KEY_SECRET = "rzp_secret_forced_check"
        assert payment_service._using_mock() is True
        assert payment_service.get_key_id() is None

        # Lock + create booking 1 -> payment-order returns payment_mode="mock" & key_id=None
        assert client.post(f"/api/shows/{show_id}/seat-locks", headers=headers, json={"seat_ids": [s1["id"]]}).status_code == 200
        bk1 = client.post(
            "/api/bookings",
            headers=headers,
            json={
                "show_id": show_id,
                "seat_ids": [s1["id"]],
                "contact_email": "siddharth.joshi@gmail.com",
                "contact_mobile": "+919876543210",
            },
        ).json()
        ord1 = client.post(f"/api/bookings/{bk1['id']}/payment-order", headers=headers)
        assert ord1.status_code == 200
        assert ord1.json()["payment_mode"] == "mock"
        assert ord1.json()["key_id"] is None
        assert ord1.json()["is_mock"] is True

        # mock-pay success confirms booking
        mp_ok = client.post(f"/api/bookings/{bk1['id']}/mock-pay", headers=headers, json={"outcome": "success"})
        assert mp_ok.status_code == 200
        assert mp_ok.json()["status"] == "Confirmed"
        assert mp_ok.json()["payment_mode"] == "mock"

        # mock-pay failure cancels booking & releases seat to Available
        assert client.post(f"/api/shows/{show_id}/seat-locks", headers=headers, json={"seat_ids": [s2["id"]]}).status_code == 200
        bk2 = client.post(
            "/api/bookings",
            headers=headers,
            json={
                "show_id": show_id,
                "seat_ids": [s2["id"]],
                "contact_email": "siddharth.joshi@gmail.com",
                "contact_mobile": "+919876543210",
            },
        ).json()
        mp_fail = client.post(f"/api/bookings/{bk2['id']}/mock-pay", headers=headers, json={"outcome": "failure"})
        assert mp_fail.status_code == 200
        assert mp_fail.json()["status"] == "Cancelled"
        seat_after = next(s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["id"] == s2["id"])
        assert seat_after["status"] == "Available"

        # Production guard: ENV=production -> mock-pay returns 404
        settings.ENV = "production"
        assert client.post(f"/api/bookings/{bk1['id']}/mock-pay", headers=headers, json={"outcome": "success"}).status_code == 404
        settings.ENV = "development"

        # Razorpay mode: MOCK_PAYMENTS=false + keys -> _using_mock is False, mock-pay returns 404
        settings.MOCK_PAYMENTS = False
        assert payment_service._using_mock() is False
        assert payment_service.get_key_id() == "rzp_test_forced_check"
        assert client.post(f"/api/bookings/{bk1['id']}/mock-pay", headers=headers, json={"outcome": "success"}).status_code == 404
    finally:
        settings.MOCK_PAYMENTS = orig_mock
        settings.RAZORPAY_KEY_ID = orig_key_id
        settings.RAZORPAY_KEY_SECRET = orig_key_sec
        settings.ENV = orig_env


def test_customer_refund_visibility_and_refunds_mine(client):
    c1 = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"}).json()
    c2 = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"}).json()
    staff = client.post("/api/auth/login", json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"}).json()

    h1 = {"Authorization": f"Bearer {c1['access_token']}"}
    h2 = {"Authorization": f"Bearer {c2['access_token']}"}
    hs = {"Authorization": f"Bearer {staff['access_token']}"}

    movies = client.get("/api/movies").json()
    show_id = client.get(f"/api/movies/{movies[0]['id']}/shows").json()[-1]["id"]
    seat = next(s for s in client.get(f"/api/shows/{show_id}/seats").json() if s["status"] == "Available")

    assert client.post(f"/api/shows/{show_id}/seat-locks", headers=h1, json={"seat_ids": [seat["id"]]}).status_code == 200
    bk = client.post(
        "/api/bookings",
        headers=h1,
        json={
            "show_id": show_id,
            "seat_ids": [seat["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
        },
    ).json()
    assert client.post(f"/api/bookings/{bk['id']}/mock-pay", headers=h1, json={"outcome": "success"}).status_code == 200

    # Cancel booking -> must show pending staff approval (never "refunded") and nested refund_request
    can = client.post(f"/api/bookings/{bk['id']}/cancel", headers=h1)
    assert can.status_code == 200
    can_body = can.json()
    assert can_body["status"] == "Cancelled"
    assert "pending staff approval" in (can_body["cancellation_message"] or "").lower()
    assert "refunded" not in (can_body["cancellation_message"] or "").lower()
    assert can_body["refund_request"] is not None
    assert can_body["refund_request"]["status"] == "Pending"
    assert can_body["refund_request"]["decided_at"] is None
    assert can_body["refund_request"]["amount"] > 0

    # Visible on GET /bookings and GET /bookings/{id}
    detail = client.get(f"/api/bookings/{bk['id']}", headers=h1)
    assert detail.status_code == 200
    assert detail.json()["refund_request"]["id"] == can_body["refund_request"]["id"]

    listing = client.get("/api/bookings?filter=cancelled", headers=h1)
    assert listing.status_code == 200
    listed_bk = next(b for b in listing.json() if b["id"] == bk["id"])
    assert listed_bk["refund_request"]["status"] == "Pending"

    # GET /refund-requests/mine shows only Arjun's requests, not Riya's
    mine_c1 = client.get("/api/refund-requests/mine", headers=h1)
    assert mine_c1.status_code == 200
    assert any(r["booking_id"] == bk["id"] for r in mine_c1.json())

    mine_c2 = client.get("/api/refund-requests/mine", headers=h2)
    assert mine_c2.status_code == 200
    assert not any(r["booking_id"] == bk["id"] for r in mine_c2.json())

    # Staff approves refund -> GET /bookings/{id} reflects Approved & decided_at
    rr_id = can_body["refund_request"]["id"]
    appr = client.patch(f"/api/refund-requests/{rr_id}", headers=hs, json={"action": "approve", "note": "Verified"})
    assert appr.status_code == 200
    detail_after = client.get(f"/api/bookings/{bk['id']}", headers=h1).json()
    assert detail_after["refund_request"]["status"] == "Approved"
    assert detail_after["refund_request"]["decided_at"] is not None


def test_account_change_password_preferences_and_export(client):
    sess1 = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"}).json()
    sess2 = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "Demo@1234"}).json()
    h1 = {"Authorization": f"Bearer {sess1['access_token']}"}
    h2 = {"Authorization": f"Bearer {sess2['access_token']}"}

    # Preferences GET & PUT
    prefs0 = client.get("/api/auth/me/preferences", headers=h1)
    assert prefs0.status_code == 200
    assert "notify_email" in prefs0.json()

    prefs1 = client.put(
        "/api/auth/me/preferences",
        headers=h1,
        json={
            "preferred_city": "Nashik",
            "preferred_language": "Hindi",
            "favourite_genres": ["Sci-Fi", "Thriller"],
            "notify_email": True,
            "notify_sms": False,
            "notify_push": True,
        },
    )
    assert prefs1.status_code == 200
    assert prefs1.json()["preferred_city"] == "Nashik"
    assert prefs1.json()["favourite_genres"] == ["Sci-Fi", "Thriller"]
    assert client.get("/api/auth/me/preferences", headers=h1).json()["preferred_language"] == "Hindi"

    # Wrong current password rejected
    bad_cp = client.post(
        "/api/auth/change-password",
        headers=h1,
        json={"current_password": "WrongPassword1", "new_password": "NewPass@2026"},
    )
    assert bad_cp.status_code in (400, 401)
    assert "error" in bad_cp.json()

    # Valid change password invalidates sess2 while keeping calling session (sess1 grace_jti) alive
    ok_cp = client.post(
        "/api/auth/change-password",
        headers=h1,
        json={
            "current_password": "Demo@1234",
            "new_password": "NewPass@2026",
            "invalidate_other_sessions": True,
        },
    )
    assert ok_cp.status_code == 200
    assert client.get("/api/auth/me", headers=h1).status_code == 200
    assert client.get("/api/auth/me", headers=h2).status_code == 401

    # Login with new password succeeds
    relogin = client.post("/api/auth/login", json={"email": "rutuja.patil@gmail.com", "password": "NewPass@2026"})
    assert relogin.status_code == 200
    h_new = {"Authorization": f"Bearer {relogin.json()['access_token']}"}

    # POST /auth/me/export returns JSON dump with preferences and refund_requests
    exp_post = client.post("/api/auth/me/export", headers=h_new)
    assert exp_post.status_code == 200
    exp_data = exp_post.json()
    assert exp_data["user"]["email"] == "rutuja.patil@gmail.com"
    assert exp_data["preferences"]["preferred_city"] == "Nashik"
    assert "refund_requests" in exp_data

    # DELETE /auth/me anonymises & revokes
    assert client.delete("/api/auth/me", headers=h_new).status_code == 200
    assert client.get("/api/auth/me", headers=h_new).status_code == 401


def test_cors_expose_headers_and_openapi_roles_error_envelope(client, fake_redis):
    from app.services import seat_lock_service

    cust = client.post("/api/auth/login", json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"}).json()
    staff = client.post("/api/auth/login", json={"email": "sayali.kulkarni@smarttheater.in", "password": "Staff@1234"}).json()
    admin = client.post("/api/auth/login", json={"email": "prajakta.deshmukh@smarttheater.in", "password": "Admin@1234"}).json()
    hc = {"Authorization": f"Bearer {cust['access_token']}"}
    hs = {"Authorization": f"Bearer {staff['access_token']}"}

    # Canonical roles only
    assert {cust["role"], staff["role"], admin["role"]} == {"Customer", "Support Staff", "Administrator"}

    # CORS preflight + Access-Control-Expose-Headers
    preflight = client.options(
        "/api/bookings",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"

    bk_list = client.get("/api/bookings", headers={**hc, "Origin": "http://localhost:5173"})
    assert bk_list.status_code == 200
    exposed = bk_list.headers.get("access-control-expose-headers", "")
    for hdr in ("X-Total-Count", "X-Page", "X-Page-Size"):
        assert hdr in exposed

    # /api/support-tickets/all legacy alias works for staff and rejects customer
    assert client.get("/api/support-tickets/all", headers=hs).status_code == 200
    assert client.get("/api/support-tickets/all", headers=hc).status_code == 403

    # OpenAPI schema accessible and contains new endpoints
    oa = client.get("/api/openapi.json")
    assert oa.status_code == 200
    paths = oa.json()["paths"]
    for required_path in (
        "/api/bookings/{booking_id}/mock-pay",
        "/api/refund-requests/mine",
        "/api/auth/change-password",
        "/api/auth/me/preferences",
        "/api/auth/me/export",
    ):
        assert required_path in paths

    # Consistent error envelope across 401, 403, 404, 422, 503
    e401 = client.get("/api/bookings")
    e403 = client.get("/api/refund-requests", headers=hc)
    e404 = client.get("/api/bookings/00000000-0000-0000-0000-000000000000", headers=hc)
    e422 = client.post("/api/bookings", headers=hc, json={"show_id": "not-a-uuid", "seat_ids": ["bad"], "contact_email": "bad"})
    for resp, code in ((e401, 401), (e403, 403), (e404, 404), (e422, 422)):
        assert resp.status_code == code
        err = resp.json().get("error")
        assert isinstance(err, dict) and {"code", "message", "details"} <= set(err.keys())

    class _DownRedis:
        def ping(self):
            raise ConnectionError("down")

    seat_lock_service.set_redis_client(_DownRedis())
    try:
        e503 = client.get("/api/ready")
        assert e503.status_code == 503
        err503 = e503.json().get("error")
        assert isinstance(err503, dict) and err503["code"] == "SERVICE_UNAVAILABLE"
    finally:
        seat_lock_service.set_redis_client(fake_redis)








