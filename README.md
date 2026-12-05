# SmartTheater — Intelligent Movie Booking & Support Ticket Triage System

Backend: `SmartTheater/backend` (FastAPI, SQLAlchemy, PostgreSQL + `pgvector`, Redis, Alembic, scikit-learn).

## Quickstart

### 1. Environment & Dependencies
```zsh
make setup
```
- Creates `SmartTheater/backend/.venv`, installs pinned dependencies from `SmartTheater/backend/requirements.txt`, and copies `.env.example` to `.env` if absent.
- If Docker is unavailable, falls back to `scripts/setup_mac.sh` (Homebrew PostgreSQL + `pgvector` + Redis).

### 2. Start Infrastructure & Run Migrations
```zsh
make up
```
Starts PostgreSQL (`pgvector`) and Redis (with `noeviction` + AOF in `docker-compose.yml`), then runs `alembic upgrade head`.

### 3. Seed Database (Idempotent)
```zsh
make seed
```
Seeds 1 Administrator, 1 Support Staff, 2 Customers, all 4 movies (`The Last Orbit`, `Velocity`, `Midnight in Kyoto`, `The Wild Within`) with `MovieEmbedding` rows, upcoming shows for the next 7 days relative to now, and `ShowSeat` rows for every show.

### 4. Run API & Tests
```zsh
make run   # Starts FastAPI on port 8000 (/api/docs, /api/health)
make test  # Runs pytest suite (uses SQLite test DB + in-memory Redis stub)
```

## Assumptions & Notes
- **Python Version:** Docker/CI target Python 3.11/3.12 (`requirements.txt` pins tested versions); local macOS environment currently runs Python 3.14 as configured.
- **Database Policy:** PostgreSQL via `DATABASE_URL` is enforced in all non-test environments. SQLite is permitted strictly when `TESTING=true` or running under `pytest`.
- **PostgreSQL + pgvector on macOS:** `docker-compose.yml` uses `pgvector/pgvector:pg15`; `scripts/setup_mac.sh` uses Homebrew `postgresql@15` or falls back to `postgresql@18` when Homebrew's `pgvector` bottle targets PG 18/19.
- **ML Dataset:** The current classifier artifacts are trained on synthetic support ticket data; reported metrics are optimistic compared to real production traffic.
