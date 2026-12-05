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
    assert {"The Last Orbit", "Velocity", "Midnight in Kyoto", "The Wild Within"} == titles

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
        json={"email": "arjun.shah@gmail.com", "password": "Demo@1234"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Find Midnight in Kyoto shows
    movies = client.get("/api/movies").json()
    kyoto = next(m for m in movies if m["title"] == "Midnight in Kyoto")
    shows = client.get(f"/api/movies/{kyoto['id']}/shows").json()
    assert len(shows) > 0
    show_id = shows[-1]["id"]

    seats = client.get(f"/api/shows/{show_id}/seats").json()
    avail_ids = [s["id"] for s in seats if s["status"] == "available"][:2]
    assert len(avail_ids) == 2

    # Create Pending booking with SMART50 discount
    book_res = client.post(
        "/api/bookings",
        headers=headers,
        json={
            "show_id": show_id,
            "seat_ids": avail_ids,
            "contact_email": "arjun.shah@gmail.com",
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
        json={"email": "arjun.shah@gmail.com", "password": "Demo@1234"},
    ).json()
    staff_login = client.post(
        "/api/auth/login",
        json={"email": "meera.nair@smarttheater.in", "password": "Staff@1234"},
    ).json()
    assert staff_login["role"] == "support_staff"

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
    assert len(ticket["transitions"]) == 1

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
            "status": "In Progress",
            "confirmed_category": "Refund",
            "note": "Verified duplicate charge, moving to refund.",
        },
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["status"] == "In Progress"
    assert updated["confirmed_category"] == "Refund"
    assert len(updated["transitions"]) == 2

    fb = seeded_db.query(FeedbackLog).filter(FeedbackLog.ticket_id == ticket["id"]).first()
    assert fb is not None
    assert fb.corrected_category == "Refund"

    # Analytics endpoint accessible by support_staff & admin
    analytics_res = client.get(
        "/api/admin/analytics",
        headers={"Authorization": f"Bearer {staff_login['access_token']}"},
    )
    assert analytics_res.status_code == 200


def test_redis_seat_lock_and_conflict(client):
    c1 = client.post(
        "/api/auth/login",
        json={"email": "arjun.shah@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]
    c2 = client.post(
        "/api/auth/login",
        json={"email": "riya.patel@gmail.com", "password": "Demo@1234"},
    ).json()["access_token"]

    movies = client.get("/api/movies").json()
    wild = next(m for m in movies if m["title"] == "The Wild Within")
    show_id = client.get(f"/api/movies/{wild['id']}/shows").json()[0]["id"]
    seats = client.get(f"/api/shows/{show_id}/seats").json()
    target_seat = next(s["id"] for s in seats if s["status"] == "available")

    # Customer 1 locks seat
    lock_res = client.post(
        f"/api/shows/{show_id}/seats/lock",
        headers={"Authorization": f"Bearer {c1}"},
        json={"seat_ids": [target_seat]},
    )
    assert lock_res.status_code == 200
    assert lock_res.json()["status"] == "locked"

    # Seat shows as locked in seat map
    updated_seats = client.get(f"/api/shows/{show_id}/seats").json()
    assert next(s for s in updated_seats if s["id"] == target_seat)["status"] == "locked"

    # Customer 2 gets 409 Conflict trying to lock or book the same seat
    conflict_lock = client.post(
        f"/api/shows/{show_id}/seats/lock",
        headers={"Authorization": f"Bearer {c2}"},
        json={"seat_ids": [target_seat]},
    )
    assert conflict_lock.status_code == 409

    # Customer 1 unlocks -> seat returns to available
    unlock_res = client.post(
        f"/api/shows/{show_id}/seats/unlock",
        headers={"Authorization": f"Bearer {c1}"},
        json={"seat_ids": [target_seat]},
    )
    assert unlock_res.status_code == 200
    after_seats = client.get(f"/api/shows/{show_id}/seats").json()
    assert next(s for s in after_seats if s["id"] == target_seat)["status"] == "available"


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
    assert "locked_until" not in ddl

