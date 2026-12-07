# SmartTheater Backend API Reference

Base URL: `/api`  
Interactive Swagger UI: `/api/docs`  
OpenAPI Spec: `/api/openapi.json`  
Error Envelope (all 4xx/5xx): `{"error": {"code": "...", "message": "...", "details": {...}}}`  
Response Header: `X-Request-ID` on every response; `X-Total-Count`, `X-Page`, `X-Page-Size` on paginated lists.

---

## 1. Health & Readiness (`Health`)
- `GET /api/health` — Reports database dialect & connection status, Redis health, ML classifier loaded state/version, Gemini configuration boolean, and `simulated_payment` mode.
- `GET /api/ready` — Readiness probe returning `200 OK` only when PostgreSQL/DB (`SELECT 1`), Redis (`PING`), and the SVM ticket classifier are all ready; returns `503 Service Unavailable` otherwise.

## 2. Authentication & Privacy (`Authentication`)
- `POST /api/auth/register` — Register a `Customer` account (`bcrypt` cost 12); returns `TokenResponse` (flat fields + nested `user`).
- `POST /api/auth/login` — Rate-limited login; enforces 15-minute `423 Locked` after 5 consecutive failures; auto-upgrades legacy `sha256_crypt` hashes to `bcrypt` cost 12.
- `POST /api/auth/logout` — Revokes the active JWT (`jti` persisted in `revoked_tokens`).
- `GET /api/auth/me` — Returns authenticated user profile.
- `PATCH /api/auth/me` — Updates `full_name` and `mobile`.
- `POST /api/auth/change-password` — Verifies `current_password`, hashes `new_password` (`bcrypt` cost 12), optionally invalidates other active sessions via `token_version` (`invalidate_other_sessions`, default `true`, while keeping the calling token via `grace_jti`), and returns a fresh JWT.
- `GET /api/auth/me/preferences` & `PUT /api/auth/me/preferences` — Read and persist customer preferences (`preferred_city`, `preferred_language`, `favourite_genres`, `notify_email`, `notify_sms`, `notify_push`).
- `GET /api/auth/me/export` & `POST /api/auth/me/export` — Exports customer profile, preferences, bookings, refund requests, and support tickets (GDPR right of access).
- `DELETE /api/auth/me` — Anonymizes customer PII and preferences across `users`, `bookings`, and `support_tickets`, clears encrypted `raw_text`, deactivates account, and revokes token.
- `POST /api/auth/forgot-password` — Rate-limited; issues single-use 30-min reset token (console in dev, SMTP in prod).
- `POST /api/auth/reset-password` — Validates token and resets password.

## 3. Admin Staff Management (`Admin Staff`) — `Administrator` only
- `POST /api/admin/staff` — Create `Support Staff` or `Administrator` user.
- `GET /api/admin/staff` — Paginated staff/admin user list.
- `PATCH /api/admin/staff/{user_id}` — Update `role` (`Customer` | `Support Staff` | `Administrator`) or `is_active`.

## 4. Movies & Semantic Search (`Movies & Shows`)
- `GET /api/movies` — Filters: `date`, `language`, `genre`, `screen`, `q` (or `search`); paginated (`page`, `page_size`).
- `GET /api/movies/{movie_id}` — Movie detail.
- `GET /api/movies/{movie_id}/shows` — Upcoming shows (`show_datetime > now`) with pricing & available seat count; accepts optional `date` query parameter (`show_date` kept as deprecated alias).
- `GET /api/movies/search/semantic?q=&limit=` — Masks PII in `q`, embeds with local `all-MiniLM-L6-v2` (pluggable), searches `movie_embeddings` via cosine distance; returns `503` if embedder/pgvector is unavailable while `GET /api/movies` stays operational.

## 5. Shows & Redis Seat Locking (`Shows & Seats`)
- `GET /api/shows/{show_id}/seats` — Reconciles expired Redis keys (`Locked_Temporary`/`Booking_Pending` -> `Available`) and returns seats with UUIDs, labels, and canonical SRS state (`Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked`).
- `POST /api/shows/{show_id}/seat-locks` (alias: `POST /api/shows/{show_id}/seats/lock`) — Rate-limited, all-or-nothing atomic Redis `SET lock:show:{show_id}:seat:{seat_no} {owner} NX EX 600`; rolls back via Lua compare-and-delete returning `409` with `unavailable_seats` on conflict, or `503` if Redis is unreachable.
- `DELETE /api/shows/{show_id}/seat-locks` (alias: `POST /api/shows/{show_id}/seats/unlock`) — Owner-checked Lua release; sets `ShowSeat` back to `Available`.

## 6. Bookings, Payments & Refunds (`Bookings`, `Payments`, `Refunds`)
- `POST /api/bookings` — Validates UUID `show_id` & `seat_ids`, verifies caller owns live Redis locks for every seat, computes server-side fees/GST/discount code, creates `Pending` booking.
- `POST /api/bookings/{booking_id}/payment-order` — Rate-limited; creates Razorpay order (or mock order when `MOCK_PAYMENTS=true`), returns `payment_mode` (`"mock"` | `"razorpay"`) and `key_id` (`null` in mock mode), and transitions seats to `Booking_Pending`.
- `POST /api/bookings/{booking_id}/mock-pay` — Dev/test mock payment endpoint (`{"outcome": "success"|"failure"}`) running the same confirmation/failure path as Razorpay verification; returns `404` when `MOCK_PAYMENTS=false` or `ENV=production`.
- `POST /api/payments/verify` — Rate-limited; HMAC-SHA256 verification; atomically marks booking `Confirmed` & seats `Booked`, releases locks; handles late payments after lock expiry via automatic `RefundRequest` flagging if seats were taken.
- `POST /api/payments/webhook` — Idempotent Razorpay webhook (`X-Razorpay-Signature`) handling `payment.captured` and `payment.failed`.
- `GET /api/bookings?filter=upcoming|past|cancelled` — Customer's own bookings (paginated), each including nested `refund_request` (`id`, `status`, `amount`, `decided_at`, `reason`, `flagged_for_review`) and `cancellation_message` when applicable.
- `GET /api/bookings/{booking_id}` — Booking detail (own booking or Staff/Admin), including `refund_request` & `cancellation_message`.
- `GET /api/bookings/{booking_id}/ticket` — E-ticket reference + QR SVG (`Confirmed` bookings only).
- `POST /api/bookings/{booking_id}/cancel` — Enforces 2-hour show cutoff, releases seats to `Available`, marks booking `Cancelled`, creates `Pending` `RefundRequest`, and returns `cancellation_message` stating refund is pending staff approval.
- `GET /api/refund-requests/mine` (`Customer`) — Paginated refund requests belonging to the authenticated customer's bookings.
- `GET /api/refund-requests` (`Support Staff`/`Administrator`) — Paginated refund queue.
- `PATCH /api/refund-requests/{refund_id}` (`Support Staff`/`Administrator`) — `approve` (triggers Razorpay/mock refund) or `reject`.

## 7. Support Tickets & ML Ops (`Support Tickets`, `Admin & ML Ops`)
- `POST /api/support-tickets?debug=false` — Rate-limited; verifies booking ownership (`403` on cross-user booking), masks PII -> 9-step deterministic preprocessing -> calibrated LinearSVC -> safety-first rules -> 3s-timeout Gemini enrichment (`ai_enrichment_unavailable` fallback), emits WebSocket event. `?debug=true` trace is disabled in production.
- `POST /api/support-tickets/preprocess` — Returns PII-masked text, cleaned output, and 9-step trace.
- `GET /api/support-tickets` — Own tickets with activity history (paginated).
- `GET /api/support-tickets/{ticket_id}` — Full ticket detail + `transitions` + `activities`.
- `GET /api/support-tickets/staff/all` (legacy hidden alias: `GET /api/support-tickets/all`) (`Support Staff`/`Administrator`) — Queue sorted `P1-CRITICAL` first then shortest SLA remaining.
- `GET /api/support-tickets/staff/notifications` (`Support Staff`/`Administrator`) — Safety escalation & SLA breach alerts.
- `PATCH /api/support-tickets/{ticket_id}/take`, `/acknowledge`, `/resolve`, `/close`, `/reopen`, `/assign-category`, `/correct-category` (and backward-compatible `PATCH /api/support-tickets/{ticket_id}`) — Strict state machine (`409 INVALID_STATE_TRANSITION` on invalid edges) + append-only `FeedbackLog`.
- `WS /api/ws/staff/tickets?token=<jwt>` — Live `Support Staff`/`Administrator` WebSocket notifications. Emits JSON frames:
  - Connected: `{"event": "connected", "user": "<full_name>", "role": "<role>"}`
  - Normal/manual ticket created: `{"event": "ticket.created", "ticket_id": "<uuid>", "reference": "ST-...", "status": "Auto_Routed|Manual_Triage", "priority": "P2-HIGH|P3-MEDIUM|P4-LOW", "category": "...", "department": "...", "safety_critical": false}`
  - Safety escalation: `{"event": "ticket.safety_escalated", "ticket_id": "<uuid>", "reference": "ST-...", "status": "Escalated", "priority": "P1-CRITICAL", "category": "...", "department": "Theater Operations", "safety_critical": true}`
  - Ticket updated: `{"event": "ticket.updated", "ticket_id": "<uuid>", "reference": "ST-...", "status": "...", "priority": "..."}`
- `GET /api/admin/model/metrics`, `GET /api/admin/feedback/export?format=csv|jsonl`, `POST /api/admin/model/retrain`, `GET/PUT /api/admin/rules` (`Administrator`).

## 8. Admin Operations & Analytics (`Admin Operations`, `Admin Analytics`)
- Movies (`POST/PATCH/DELETE /api/admin/movies`), Theaters (`GET/POST /api/admin/theaters`), Screens (`GET/POST/PATCH/DELETE /api/admin/screens`), Shows (`GET/POST/PATCH/DELETE /api/admin/shows`), Seat block/release (`PATCH /api/admin/shows/{id}/seats/{seat_id}/block|release`), Discount codes (`GET/POST/PATCH/DELETE /api/admin/discount-codes`).
- `GET /api/admin/analytics` (alias: `GET /api/analytics/dashboard`) — `days`, `start_date`, `end_date`; returns RevPAS, occupancy %, 6-category ticket volume, routing share, SLA compliance, correction rate, accuracy trend.
- `GET /api/admin/analytics/export` — Streaming CSV report.

