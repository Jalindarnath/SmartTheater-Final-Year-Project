# SmartTheater Deployment & Operations Guide

## 1. Environment Variables
See `SmartTheater/backend/.env.example` for the complete list. Key production requirements enforced by `validate_production_settings()`:
- `ENV=production`, `DEBUG=false`, `LOG_FORMAT=json`
- `SECRET_KEY`: Random string >= 32 chars (default dev strings are rejected).
- `TICKET_ENCRYPTION_KEY`: Base64 URL-safe Fernet key (`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`).
- `DATABASE_URL`: PostgreSQL + pgvector DSN (`sqlite` is rejected outside `TESTING=true`).
- `REDIS_URL`: Redis 7 URL with AOF + `noeviction`.
- Payments: Either set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, or set `MOCK_PAYMENTS=true` explicitly.

---

## 2. Production Stack (Docker Compose + Caddy + Gunicorn)
```zsh
docker compose -f docker-compose.prod.yml up -d --build
```
Services:
- **postgres** (`pgvector/pgvector:pg15`): Persistent volume `pgdata_prod`, healthchecked via `pg_isready`.
- **redis** (`redis:7-alpine`): `--appendonly yes`, `--maxmemory-policy noeviction`, password-protected.
- **backend** (`SmartTheater/backend/Dockerfile`): Multi-stage Python 3.12 non-root image running `gunicorn app.main:app -k uvicorn.workers.UvicornWorker --workers 4`. Readiness probe at `/api/ready`.
- **caddy** (`caddy:2-alpine`): Terminates TLS, adds security headers (`HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), proxies `/api/*` and WebSockets (`/api/ws/*`) to `backend:8000`.

### First-Time Database Bootstrap (Production)
```zsh
docker compose -f docker-compose.prod.yml exec backend alembic upgrade head
docker compose -f docker-compose.prod.yml exec backend python -m app.cli train
docker compose -f docker-compose.prod.yml exec backend python -m app.cli create-admin \
  --email admin@yourdomain.com --password '<strong-password>' --name 'Admin'
```
*(Demo seed `python -m app.db.seed` intentionally refuses to run when `ENV=production` unless `ALLOW_PRODUCTION_SEED=true`.)*

---

## 3. Local macOS Development (Without Docker)
Use `./scripts/setup_mac.sh` or `make setup && make up && make seed && make run`:
- Installs PostgreSQL + `pgvector` + Redis via Homebrew.
- Creates database `smarttheater` and `CREATE EXTENSION IF NOT EXISTS vector`.
- Runs `alembic upgrade head`, trains the calibrated LinearSVC classifier (`python -m app.cli train`), and seeds relative 7-day show data (`python -m app.db.seed`).

---

## 4. Scheduled Operations & Disaster Recovery
- **Nightly PostgreSQL Backup:**
  ```zsh
  DATABASE_URL=postgresql://... BACKUP_DIR=/var/backups/smarttheater ./scripts/backup_postgres.sh
  ```
- **Restore from Backup:**
  ```zsh
  DATABASE_URL=postgresql://... ./scripts/restore_postgres.sh /var/backups/smarttheater/smarttheater_YYYYMMDD_HHMMSSZ.dump
  ```
- **Stale Payment Reconciliation** (recommended cron every 15m):
  ```zsh
  python -m app.cli reconcile-payments --age-minutes 15
  ```
- **Daily Unapproved Refund Report** (recommended daily cron):
  ```zsh
  python -m app.cli refund-report
  ```
- **Ticket Raw-Text Retention Purge** (automatically runs in background sweep; also runnable via cron):
  ```zsh
  python -m app.cli purge-raw-text
  ```
- **Smoke Test Verification:**
  ```zsh
  BASE_URL=http://127.0.0.1:8000 ./scripts/smoke_test.sh
  ```

