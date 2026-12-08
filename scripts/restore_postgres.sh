#!/usr/bin/env bash
# Restore a custom-format PostgreSQL backup cleanly
set -euo pipefail

DUMP_FILE="${1:?Usage: restore_postgres.sh <path-to-dump-file>}"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL must be set}"

echo "[restore] Restoring ${DUMP_FILE} into target database..."
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="${DATABASE_URL}" "${DUMP_FILE}"
echo "[restore] Restore complete."

