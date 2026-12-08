#!/usr/bin/env bash
set -euo pipefail

# macOS Homebrew setup for PostgreSQL (15 or pgvector-supported), pgvector, and Redis 7.
# Falls back to postgresql@18 if Homebrew's pgvector bottle only targets 18/19.

if ! command -v brew >/dev/null 2>&1; then
  echo "[ERROR] Homebrew is required on macOS when Docker is not used." >&2
  exit 1
fi

echo "==> Installing pgvector, PostgreSQL, and Redis via Homebrew..."
brew install pgvector redis

PG_FORMULA="postgresql@15"
if [ -d "/opt/homebrew/opt/pgvector/share/postgresql@15" ] || [ -d "/usr/local/opt/pgvector/share/postgresql@15" ]; then
  PG_FORMULA="postgresql@15"
elif [ -d "/opt/homebrew/Cellar/pgvector" ] && ls /opt/homebrew/Cellar/pgvector/*/share/postgresql@18 >/dev/null 2>&1; then
  echo "[INFO] Homebrew pgvector bottle targets PostgreSQL 18; installing postgresql@18 for native extension support."
  PG_FORMULA="postgresql@18"
fi

brew install "${PG_FORMULA}"
brew link --overwrite --force "${PG_FORMULA}" || true

echo "==> Starting ${PG_FORMULA} and redis..."
brew services start "${PG_FORMULA}"
brew services start redis

PG_BIN="$(brew --prefix "${PG_FORMULA}")/bin"
export PATH="${PG_BIN}:${PATH}"

echo "==> Waiting for PostgreSQL to accept connections..."
for _ in $(seq 1 20); do
  if pg_isready >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "==> Creating postgres superuser and smarttheater database..."
psql -d postgres -tc "SELECT 1 FROM pg_roles WHERE rolname = 'postgres'" | grep -q 1 || \
  psql -d postgres -c "CREATE USER postgres WITH SUPERUSER PASSWORD 'postgres';"

psql -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = 'smarttheater'" | grep -q 1 || \
  createdb -U postgres smarttheater

psql -U postgres -d smarttheater -c "CREATE EXTENSION IF NOT EXISTS vector;"

echo "==> Verifying Redis..."
redis-cli ping

echo "[OK] Local PostgreSQL (${PG_FORMULA}), pgvector, and Redis are ready."

