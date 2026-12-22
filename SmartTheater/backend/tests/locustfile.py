"""
Locust load test for SmartTheater critical paths:
- Browse movies & show seat map
- Acquire + release atomic Redis seat locks
- Submit support tickets
"""

from __future__ import annotations

import random
from locust import HttpUser, between, task


class TheaterGuestAndCustomer(HttpUser):
    wait_time = between(0.5, 2.0)

    def on_start(self) -> None:
        resp = self.client.post(
            "/api/auth/login",
            json={"email": "siddharth.joshi@gmail.com", "password": "Demo@1234"},
        )
        self.token = resp.json().get("access_token") if resp.status_code == 200 else None
        self.headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        movies = self.client.get("/api/movies").json()
        self.movie_id = movies[0]["id"] if movies else None
        shows = self.client.get(f"/api/movies/{self.movie_id}/shows").json() if self.movie_id else []
        self.show_id = shows[0]["id"] if shows else None

    @task(4)
    def browse_movies_and_seat_map(self) -> None:
        self.client.get("/api/movies")
        if self.show_id:
            self.client.get(f"/api/shows/{self.show_id}/seats")

    @task(2)
    def lock_and_unlock_available_seat(self) -> None:
        if not self.show_id or not self.token:
            return
        seats_resp = self.client.get(f"/api/shows/{self.show_id}/seats")
        if seats_resp.status_code != 200:
            return
        avail = [s["id"] for s in seats_resp.json() if s["status"] == "Available"]
        if not avail:
            return
        seat_id = random.choice(avail)
        with self.client.post(
            f"/api/shows/{self.show_id}/seat-locks",
            headers=self.headers,
            json={"seat_ids": [seat_id]},
            catch_response=True,
        ) as lock_res:
            if lock_res.status_code in (200, 409):
                lock_res.success()
            else:
                lock_res.failure(f"Unexpected lock status {lock_res.status_code}")
        self.client.request(
            "DELETE",
            f"/api/shows/{self.show_id}/seat-locks",
            headers=self.headers,
            json={"seat_ids": [seat_id]},
        )

    @task(1)
    def submit_support_ticket(self) -> None:
        if not self.token:
            return
        self.client.post(
            "/api/support-tickets",
            headers=self.headers,
            json={
                "subject": "Load test promo discount query",
                "description": "Promo code WELCOME20 failed to apply during simulated load check.",
            },
        )

