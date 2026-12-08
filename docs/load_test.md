# SmartTheater Load Testing & Performance Targets

Load test harness: `SmartTheater/backend/tests/locustfile.py` (`TheaterGuestAndCustomer` Locust user class).

## Scenarios Covered
1. **Browse & Seat Map Polling** (`weight=4`): `GET /api/movies` and `GET /api/shows/{show_id}/seats` (read-time lock reconciliation).
2. **Atomic Redis Seat Lock / Release** (`weight=2`): `POST /api/shows/{show_id}/seat-locks` (expects `200` on win or `409` on contention under lock race) followed by `DELETE /api/shows/{show_id}/seat-locks`.
3. **Support Ticket Submission & Triage** (`weight=1`): `POST /api/support-tickets` exercising PII masking, 9-step preprocessing, calibrated LinearSVC inference, deterministic rule evaluation, and enrichment fallback.

## Running Locust Locally / Against Staging
```zsh
cd SmartTheater/backend
pip install locust
locust -f tests/locustfile.py --host=http://127.0.0.1:8000 --users 50 --spawn-rate 10 --run-time 1m --headless
```

## Target SLOs
| Endpoint | Target p95 Latency | Notes |
|---|---|---|
| `GET /api/movies`, `GET /api/shows/{id}/seats` | < 150 ms | Read path with indexed SQL + Redis `MGET` scan |
| `POST /api/shows/{id}/seat-locks` | < 100 ms | Atomic Redis `SET NX EX` pipeline + Lua rollback on conflict |
| `POST /api/support-tickets` | < 350 ms (without Gemini) / < 3.5 s (with Gemini 3s timeout) | SVM runs locally in-memory (< 10 ms); Gemini strictly bounded by 3s timeout + fallback |
| `GET /api/admin/analytics` | < 500 ms | Aggregated DB query with date range filter |

## Rate-Limit Note for Load Runs
Default per-IP rate limits (`RATELIMIT_LOGIN_PER_MIN`, `RATELIMIT_SEAT_LOCK_PER_MIN`, `RATELIMIT_TICKET_PER_MIN`) will intentionally return `429 RATE_LIMITED` from a single Locust client IP under sustained load. During synthetic benchmark runs in staging, raise the `RATELIMIT_*` env vars or set `RATE_LIMIT_ENABLED=false` explicitly.

