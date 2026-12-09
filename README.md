# SmartTheater — Intelligent Movie Booking & Support Ticket Triage System

Backend: `SmartTheater/backend` (FastAPI, SQLAlchemy, PostgreSQL + `pgvector`, Redis, Alembic, scikit-learn).

## Quickstart

### 1. Environment & Dependencies
```zsh
make setup
```
- Creates `SmartTheater/backend/.venv`, installs pinned dependencies from `SmartTheater/backend/requirements.txt`, and copies `.env.example` to `.env` if absent.
- If Docker is unavailable, falls back to `scripts/setup_mac.sh` (Homebrew PostgreSQL + `pgvector` + Redis).

### 2. Start Infrastructure, Migrate & Train Classifier
```zsh
make up
cd SmartTheater/backend && .venv/bin/python -m app.cli train
```
Starts PostgreSQL (`pgvector`) and Redis (`noeviction` + AOF in `docker-compose.yml`), runs `alembic upgrade head`, and trains/saves the calibrated LinearSVC ticket classifier on `app/ml/data/smarttheater_tickets_6cat.csv`.

### 3. Seed Database (Idempotent)
```zsh
make seed
```
Seeds 1 `Administrator`, 1 `Support Staff`, 2 `Customer` accounts, all 4 movies (`The Last Orbit`, `Velocity`, `Midnight in Kyoto`, `The Wild Within`) with `MovieEmbedding` rows, upcoming shows for the next 7 days relative to now, `ShowSeat` rows for every show, sample discount codes, confirmed booking, and demo support tickets.

### 4. Run API, Frontends, CLI & Tests
```zsh
make run                                            # Shared FastAPI backend on port 8000 (/api/docs, /api/health, /api/ready)
make run-customer                                   # Customer & Support Portal (SmartTheater/frontend) on http://localhost:5173
make run-admin                                      # Standalone Admin Panel (SmartTheater/admin-panel/frontend) on http://localhost:5174
make test                                           # Runs full backend pytest suite
cd SmartTheater/backend && .venv/bin/python -m app.cli demo   # Prints 9-step preprocessing & triage trace on 5 sample tickets
./scripts/smoke_test.sh                             # End-to-end smoke test against live server
```

### Role-Based Access & Portals
- **Customer (`Customer`):** Signs in on Customer Panel (`http://localhost:5173`) to browse movies, lock/book seats, pay via Razorpay, view e-tickets, cancel & track refunds, and submit support tickets.
- **Support Staff (`Support Staff`):** Signs in via Customer Panel `/login` and automatically redirects to `/support/dashboard` (manage tickets, reply to customers, inspect linked bookings & payments, and approve/reject refund requests).
- **Administrator (`Administrator`):** Signs in on dedicated Admin Panel (`http://localhost:5174`, shared FastAPI backend + PostgreSQL DB) with 12 modules: Dashboard & Analytics, Staff Management, Movie Management, Screens & Seats, Show Management, Pricing Management, Bookings & Payments, Refund Management, Discounts & Coupons, Customer Management, Support Ticket Management, and Activity Logs.

### Frontend Verification
```zsh
cd SmartTheater/frontend && npm install && npm run lint && npm run build && npm run test:e2e
cd SmartTheater/admin-panel/frontend && npm install && npm run lint && npm run build && npm run test:e2e
```

## CLI Commands (`python -m app.cli`)
- `train`: Train & version calibrated LinearSVC (`TfidfVectorizer` + `CalibratedClassifierCV`).
- `demo`: Run PII masking + 9-step deterministic preprocessing trace on 5 sample raw tickets.
- `create-admin --email ... --password ...`: Create or promote an `Administrator` account (used in production).
- `reconcile-payments --age-minutes 15`: Expire stale `Pending` bookings and release unpaid seats.
- `refund-report`: Summarize unapproved `Pending` `RefundRequest` rows.
- `purge-raw-text`: Null out encrypted `SupportTicket.raw_text` older than `RAW_TEXT_RETENTION_DAYS`.

## Documentation
- [API Reference](docs/API.md)
- [API Contract Changes (for Frontend)](docs/API_CHANGES.md)
- [SRS Traceability Matrix](docs/TRACEABILITY.md)
- [Production Deployment & Operations](docs/DEPLOYMENT.md)
- [Load Testing Guide](docs/load_test.md)

## Fixed Architecture Decisions & Assumptions
- **Fixed Ticket Categories (6):** `Booking`, `Discounts`, `Payment`, `Refund`, `Seating`, `Technical Issues` (`app/services/routing_service.py` `CATEGORY_TO_DEPARTMENT` mapping preserved).
- **Fixed Ticket States (9):** `Submitted`, `PII_Sanitized`, `Classified`, `Auto_Routed`, `Manual_Triage`, `In_Progress`, `Escalated`, `Resolved`, `Closed`.
- **Fixed Seat States (5):** `Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked`.
- **Gemini Scope:** Display-only (`sentiment`, one-sentence `summary`, `entities`) with 3-second timeout + deterministic fallback; PII masked before every AI/embedding call.
- **Python Version:** Docker/CI target Python `3.12-slim`; local macOS `.venv` runs on installed Python 3.14 cleanly using pinned/compatible wheels.
- **PostgreSQL + pgvector on macOS:** `docker-compose.yml` & `docker-compose.prod.yml` use `pgvector/pgvector:pg15`; local macOS Homebrew runs PostgreSQL + pgvector 0.8.x cleanly.
- **SRS Document:** `SmartTheater_SRS_v1.3.docx` is absent from the repository; requirements in `docs/TRACEABILITY.md` map directly to the SRS alignment specification.
- **ML Dataset:** Classifier artifacts are trained on `smarttheater_tickets_6cat.csv`; `safety_rule_test_cases.csv` is strictly reserved for rules evaluation and never included in training.
