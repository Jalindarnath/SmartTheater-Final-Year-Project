#!/usr/bin/env bash
# Nightly PostgreSQL backup script for SmartTheater
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL must be set}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/smarttheater_${STAMP}.dump"

echo "[backup] Dumping PostgreSQL to ${OUT_FILE}..."
pg_dump --format=custom --no-owner --no-privileges --dbname="${DATABASE_URL}" --file="${OUT_FILE}"

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -name "smarttheater_*.dump" -type f -mtime +"${RETENTION_DAYS}" -delete

echo "[backup] Completed: ${OUT_FILE}"

