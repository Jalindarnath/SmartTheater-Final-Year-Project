#!/usr/bin/env bash
# End-to-end smoke test against a running SmartTheater backend (dev or staging).
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:8000}"

echo "[1/6] Checking /api/health and /api/ready..."
curl -fsS "${BASE_URL}/api/health" | grep -q '"status":"ok"'
curl -fsS "${BASE_URL}/api/ready" | grep -q '"status":"ready"'

echo "[2/6] Logging in as customer and staff..."
CUST_TOKEN="$(curl -fsS -X POST "${BASE_URL}/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"arjun.shah@gmail.com","password":"Demo@1234"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["access_token"])')"
STAFF_TOKEN="$(curl -fsS -X POST "${BASE_URL}/api/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"meera.nair@smarttheater.in","password":"Staff@1234"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["access_token"])')"

echo "[3/6] Browsing movies and shows..."
MOVIE_ID="$(curl -fsS "${BASE_URL}/api/movies" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')"
SHOW_ID="$(curl -fsS "${BASE_URL}/api/movies/${MOVIE_ID}/shows" | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')"
SEAT_ID="$(curl -fsS "${BASE_URL}/api/shows/${SHOW_ID}/seats" | python3 -c 'import sys,json; print(next(s["id"] for s in json.load(sys.stdin) if s["status"]=="Available"))')"

echo "[4/6] Acquiring & releasing atomic Redis seat lock..."
curl -fsS -X POST "${BASE_URL}/api/shows/${SHOW_ID}/seat-locks" \
  -H "Authorization: Bearer ${CUST_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{\"seat_ids\":[\"${SEAT_ID}\"]}" | grep -q 'Locked_Temporary'
curl -fsS -X DELETE "${BASE_URL}/api/shows/${SHOW_ID}/seat-locks" \
  -H "Authorization: Bearer ${CUST_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{\"seat_ids\":[\"${SEAT_ID}\"]}" >/dev/null

echo "[5/6] Submitting support ticket & verifying staff queue..."
TICKET_ID="$(curl -fsS -X POST "${BASE_URL}/api/support-tickets" \
  -H "Authorization: Bearer ${CUST_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{"subject":"Smoke test ticket","description":"Checking promo code WELCOME20 discount application issue"}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')"
curl -fsS -X PATCH "${BASE_URL}/api/support-tickets/${TICKET_ID}/take" \
  -H "Authorization: Bearer ${STAFF_TOKEN}" \
  -H 'Content-Type: application/json' -d '{}' | grep -q '"In_Progress"'

echo "[6/6] Verifying analytics CSV export..."
curl -fsS "${BASE_URL}/api/admin/analytics/export" \
  -H "Authorization: Bearer ${STAFF_TOKEN}" | grep -q 'revpas'

echo "[OK] Smoke test passed cleanly against ${BASE_URL}."

