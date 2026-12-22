"""Tests for Admin Panel & Support Dashboard shared backend extensions."""

from datetime import datetime, timedelta, timezone


def _login(client, email: str, password: str) -> dict:
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_admin_panel_crud_pricing_sync_customers_and_activity_logs(client):
    admin_hdr = _login(client, "prajakta.deshmukh@smarttheater.in", "Admin@1234")
    staff_hdr = _login(client, "sayali.kulkarni@smarttheater.in", "Staff@1234")
    cust_hdr = _login(client, "siddharth.joshi@gmail.com", "Demo@1234")

    # 1. Customer & Support Staff blocked from admin-only endpoints
    assert client.get("/api/admin/customers", headers=cust_hdr).status_code == 403
    assert client.get("/api/admin/customers", headers=staff_hdr).status_code == 403
    assert client.get("/api/admin/activity-logs", headers=staff_hdr).status_code == 403
    assert client.get("/api/admin/movies", headers=staff_hdr).status_code == 403

    # 2. Admin movies list returns deactivated movies too
    movies = client.get("/api/admin/movies", headers=admin_hdr).json()
    assert len(movies) >= 4
    first_movie = movies[0]
    assert client.delete(f"/api/admin/movies/{first_movie['id']}", headers=admin_hdr).status_code == 200
    all_movies = client.get("/api/admin/movies", headers=admin_hdr).json()
    deactivated = [m for m in all_movies if m["id"] == first_movie["id"]][0]
    assert deactivated["is_active"] is False
    # Restore movie active
    res_patch = client.patch(f"/api/admin/movies/{first_movie['id']}", json={"is_active": True}, headers=admin_hdr)
    assert res_patch.status_code == 200 and res_patch.json()["is_active"] is True

    # 3. Screen seat layout & Show pricing sync
    screens = client.get("/api/admin/screens", headers=admin_hdr).json()
    assert len(screens) >= 1
    scr = screens[0]
    seats_res = client.get(f"/api/admin/screens/{scr['id']}/seats", headers=admin_hdr)
    assert seats_res.status_code == 200
    scr_seats = seats_res.json()
    assert len(scr_seats) > 0
    one_seat = scr_seats[0]
    upd_seat = client.patch(
        f"/api/admin/screens/{scr['id']}/seats/{one_seat['id']}",
        json={"seat_type": "recliner", "is_accessible": True},
        headers=admin_hdr,
    )
    assert upd_seat.status_code == 200
    assert upd_seat.json()["seat_type"] == "recliner"

    shows = client.get("/api/admin/shows", headers=admin_hdr).json()
    assert len(shows) >= 1
    target_show = shows[0]
    assert target_show.get("movie_title")
    new_std = float(target_show["standard_price"]) + 30.0
    new_prem = float(target_show["premium_price"]) + 40.0
    res_price = client.patch(
        f"/api/admin/shows/{target_show['id']}",
        json={"standard_price": new_std, "premium_price": new_prem, "gst_rate": 0.18},
        headers=admin_hdr,
    )
    assert res_price.status_code == 200
    show_seats = client.get(f"/api/shows/{target_show['id']}/seats").json()
    avail_std = [s for s in show_seats if s["status"] == "Available" and s["seat_type"] == "standard"]
    if avail_std:
        assert avail_std[0]["price"] == new_std

    # 4. Customer list & detail
    cust_res = client.get("/api/admin/customers?search=Arjun", headers=admin_hdr)
    assert cust_res.status_code == 200
    custs = cust_res.json()
    assert len(custs) >= 1
    arjun = custs[0]
    assert arjun["bookings_count"] >= 1
    det_res = client.get(f"/api/admin/customers/{arjun['id']}", headers=admin_hdr)
    assert det_res.status_code == 200
    assert len(det_res.json()["recent_bookings"]) >= 1

    # 5. Activity logs captured admin mutations
    logs_res = client.get("/api/admin/activity-logs", headers=admin_hdr)
    assert logs_res.status_code == 200
    logs = logs_res.json()
    actions = {l["action"] for l in logs}
    assert "movie.updated" in actions
    assert "show.updated" in actions
    assert "seat.updated" in actions


def test_support_staff_can_inspect_bookings_payments_and_enriched_refunds(client):
    admin_hdr = _login(client, "prajakta.deshmukh@smarttheater.in", "Admin@1234")
    staff_hdr = _login(client, "sayali.kulkarni@smarttheater.in", "Staff@1234")
    cust_hdr = _login(client, "siddharth.joshi@gmail.com", "Demo@1234")

    # Customer cannot list all bookings or payments
    assert client.get("/api/admin/bookings", headers=cust_hdr).status_code == 403
    assert client.get("/api/admin/payments", headers=cust_hdr).status_code == 403

    # Create a future confirmed booking & cancel it -> creates refund request
    movies = client.get("/api/movies").json()
    shows = client.get(f"/api/movies/{movies[0]['id']}/shows").json()
    target_show = shows[-1]
    seats = client.get(f"/api/shows/{target_show['id']}/seats").json()
    avail = next(s for s in seats if s["status"] == "Available")

    assert client.post(
        f"/api/shows/{target_show['id']}/seat-locks",
        json={"seat_ids": [avail["id"]]},
        headers=cust_hdr,
    ).status_code == 200

    bk_res = client.post(
        "/api/bookings",
        json={
            "show_id": target_show["id"],
            "seat_ids": [avail["id"]],
            "contact_email": "siddharth.joshi@gmail.com",
            "contact_mobile": "+919876543210",
        },
        headers=cust_hdr,
    )
    assert bk_res.status_code == 201
    booking = bk_res.json()

    assert client.post(
        f"/api/bookings/{booking['id']}/mock-pay",
        json={"outcome": "success"},
        headers=cust_hdr,
    ).status_code == 200

    # Support staff CAN inspect the booking by ID and list bookings/payments
    staff_bk = client.get(f"/api/bookings/{booking['id']}", headers=staff_hdr)
    assert staff_bk.status_code == 200
    assert staff_bk.json()["reference"] == booking["reference"]
    assert staff_bk.json()["payment"]["status"] == "Success"

    staff_bks = client.get(f"/api/admin/bookings?search={booking['reference']}", headers=staff_hdr)
    assert staff_bks.status_code == 200
    assert any(b["id"] == booking["id"] for b in staff_bks.json())

    staff_pays = client.get(f"/api/admin/payments?search={booking['reference']}", headers=staff_hdr)
    assert staff_pays.status_code == 200
    assert any(p["booking_id"] == booking["id"] for p in staff_pays.json())

    # Cancel booking -> refund request includes booking_reference & customer info
    assert client.post(f"/api/bookings/{booking['id']}/cancel", headers=cust_hdr).status_code == 200
    refunds_res = client.get("/api/refund-requests?status=Pending", headers=staff_hdr)
    assert refunds_res.status_code == 200
    match = next(r for r in refunds_res.json() if r["booking_id"] == booking["id"])
    assert match["booking_reference"] == booking["reference"]
    assert match["customer_email"] == "siddharth.joshi@gmail.com"
    assert match["customer_name"] == "Siddharth Joshi"

    # Admin can inspect activity logs after refund approval
    assert client.patch(
        f"/api/refund-requests/{match['id']}",
        json={"action": "approve", "note": "Approved in test"},
        headers=staff_hdr,
    ).status_code == 200
    logs = client.get("/api/admin/activity-logs?entity_type=refund_request", headers=admin_hdr).json()
    assert any(l["entity_id"] == match["id"] and l["action"] == "refund.approved" for l in logs)

