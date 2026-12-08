# SmartTheater API Contract Changes

This document records backend API contract additions and fixes for the frontend integration phase.

## Phase A1 & A2 Updates

1. **Uniform Error Format & Request IDs**
   - All errors (`HTTPException`, validation `422`, `500`) now return:
     ```json
     {
       "error": {
         "code": "CONFLICT",
         "message": "Human-readable message",
         "details": { "request_id": "..." }
       }
     }
     ```
   - Every response includes `X-Request-ID`.

2. **Pagination on List Endpoints**
   - `GET /api/movies`, `GET /api/bookings`, `GET /api/support-tickets`, `GET /api/support-tickets/staff/all` accept `page` (default `1`) and `page_size` (default `20`, max `100`).
   - Pagination metadata headers: `X-Total-Count`, `X-Page`, `X-Page-Size`.

3. **Auth (`POST /api/auth/login`, `POST /api/auth/register`)**
   - `TokenResponse` returns both flat fields (`access_token`, `token_type`, `user_id`, `full_name`, `email`, `role`) **and** a nested `user` object (`{"user_id", "full_name", "email", "role"}`) so `AuthContext.jsx` works without breaking existing clients.
   - Passwords use `bcrypt` (cost 12). Legacy `sha256_crypt` (`$5$`) hashes are automatically upgraded to `bcrypt` on next successful login.
   - Roles follow the three SRS roles: `Customer`, `Support Staff`, `Administrator` (updated from `customer`, `support_staff`, `admin` in Phase B1; frontend `AuthContext.jsx` / `Navbar.jsx` should match `"Customer"`, `"Support Staff"`, `"Administrator"`).

## Phase B1 Updates (Auth & Access)
- Added `POST /api/auth/logout` (JWT `jti` revocation).
- Added `PATCH /api/auth/me` (update authenticated user's `full_name` and `mobile`).
- Added `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` (single-use 30-minute token; logged in dev, SMTP in prod).
- Enforced temporary account lockout (`423 Locked` for 15 minutes) after 5 consecutive failed logins.
- Added Administrator staff management endpoints (`POST /api/admin/staff`, `GET /api/admin/staff`, `PATCH /api/admin/staff/{user_id}`).

## Phase B2 Updates (Movies, Semantic Search, Screens, Shows, Discounts)
- `ShowSeat.status` values updated to the 5 canonical SRS states: `Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked` (replaces `available`, `locked`, `booked`, `blocked`).
- `GET /api/movies` now supports `date`, `language`, `genre`, `screen`, and `q` (keeping `search` as a legacy alias).
- Added `GET /api/movies/search/semantic?q=&limit=` (masks PII before embedding, uses pgvector cosine distance, returns `503` if local embedder or pgvector is unavailable).
- Added Administrator CRUD endpoints:
  - `POST/PATCH/DELETE /api/admin/movies` (auto-regenerates `MovieEmbedding`).
  - `GET/POST /api/admin/theaters`, `GET/POST/PATCH/DELETE /api/admin/screens` (auto-creates `Seat` layout).
  - `GET/POST/PATCH/DELETE /api/admin/shows` (overlap detection + auto-creates `ShowSeat` rows).
  - `PATCH /api/admin/shows/{show_id}/seats/{seat_id}/block` & `/release`.
  - `GET/POST/PATCH/DELETE /api/admin/discount-codes`.

## Phase B3 Updates (Redis Seat Locking & Reconciliation)
- Added `POST /api/shows/{show_id}/seat-locks` (all-or-nothing atomic Redis `SET lock:show:{id}:seat:{no} owner NX EX 600`, returns `expires_at` or `409` with `unavailable_seats`, or `503` if Redis is down).
- Added `DELETE /api/shows/{show_id}/seat-locks` (owner-checked Lua release + resets `ShowSeat` -> `Available`).
- Kept `POST /api/shows/{show_id}/seats/lock` and `POST /api/shows/{show_id}/seats/unlock` as aliases.
- Added automatic expiry reconciliation on seat-map reads (`GET /api/shows/{id}/seats`) and via a 30-second background sweep in FastAPI `lifespan`.

## Phase B4 Updates (Payments, Webhooks, E-Tickets, Refunds)
- `POST /api/bookings` now requires caller to hold live Redis seat locks (`409` if missing); `payment_method` defaults to `"upi"`.
- Added `POST /api/bookings/{booking_id}/payment-order` (creates Razorpay/mock order, sets seats to `Booking_Pending`).
- Added `POST /api/payments/verify` (HMAC-SHA256 verification, atomic confirmation + lock release, or late-payment `RefundRequest` flagging) and `POST /api/payments/webhook` (idempotent `payment.captured` / `payment.failed`).
- Added `GET /api/bookings/{booking_id}/ticket` returning e-ticket details + QR SVG for `Confirmed` bookings.
- `GET /api/bookings` supports `?filter=upcoming|past|cancelled`.
- `POST /api/bookings/{booking_id}/cancel` creates a `Pending` `RefundRequest` (no automatic refund).
- Added `GET /api/refund-requests` and `PATCH /api/refund-requests/{id}` (`approve` / `reject`) for `Support Staff` / `Administrator`.

4. **Bookings (`POST /api/bookings`, `GET /api/bookings`, `GET /api/bookings/{id}`)**
   - `POST /api/bookings` strictly requires `contact_email`, `contact_mobile` (not `customer_email`/`customer_mobile`), and valid UUIDs for `show_id` and `seat_ids` (seat labels like `"H7"` are rejected with `422`).
   - `BookingItemResponse` now includes `show_id` and `seat_id` UUIDs alongside `seat_label`, `seat_type`, `price`.
   - `Booking.status` values: `Pending`, `Confirmed`, `Cancelled`, `Expired`.

5. **Analytics (`GET /api/admin/analytics`, alias `GET /api/analytics/dashboard`)**
   - Added `GET /api/analytics/dashboard` alias to match `frontend/src/services/api.js`.
   - Fixed `movie_stats` so `bookings` counts `DISTINCT` bookings (not booked seats) and `net_revenue` sums per-seat `BookingItem.price` (not `Booking.ticket_amount` multiplied per seat).
   - `ai_triage_accuracy` is computed from `confirmed_category` or `FeedbackLog` corrections and returns `"insufficient data"` (never `None`) alongside `ai_triage_insufficient_data: bool`, `ai_triage_status`, and `ai_triage_reviewed_count`.

6. **Support Tickets (`GET /api/support-tickets`, `GET /api/support-tickets/staff/all`, `PATCH /api/support-tickets/{id}`)**
   - List responses (`TicketListResponse`) now include `activities` (activity history) and `sla_due_at`.
   - Field names on responses: `category`, `confidence`, `summary`, `masked_text`, `entities`, `model_version`, `sla_due_at`, `booking_id`.
   - `PATCH /api/support-tickets/{id}` accepts canonical Phase B5 status transitions (see below) and returns the full `TicketResponse` including `transitions` and `activities`.

## Phase B5 Updates (Support Ticket Pipeline, Calibrated SVM, Rules, Gemini & ML Ops)
- **Canonical Ticket Categories (unchanged):** `Booking`, `Discounts`, `Payment`, `Refund`, `Seating`, `Technical Issues`.
- **Canonical Ticket States:** `Submitted`, `PII_Sanitized`, `Classified`, `Auto_Routed`, `Manual_Triage`, `In_Progress`, `Escalated`, `Resolved`, `Closed` (replaces `Open` and `In Progress`). Invalid transitions return `409 INVALID_STATE_TRANSITION`.
- **Canonical Priorities:** `P1-CRITICAL`, `P2-HIGH`, `P3-MEDIUM`, `P4-LOW` (replaces `Critical`, `High`, `Medium`, `Low`).
- **Triage & Preprocessing Endpoints:**
  - `POST /api/support-tickets` (`?debug=true` disabled in production): verifies booking ownership if linked (`403` otherwise), runs PII masking -> 9-step deterministic preprocessing -> calibrated LinearSVC classifier -> safety-first rules engine -> 3s-timeout Gemini enrichment (or fallback with `ai_enrichment_unavailable=true`), emits live WebSocket events, and persists immutable transitions + append-only logs.
  - `POST /api/support-tickets/preprocess`: returns masked text, preprocessed output, and 9-step trace.
  - `GET /api/support-tickets/staff/all`: sorted `P1-CRITICAL` first, then shortest SLA remaining.
  - `GET /api/support-tickets/staff/notifications`: duty alerts for safety escalations and SLA breaches.
  - Dedicated staff workflow actions: `PATCH /api/support-tickets/{id}/take`, `/acknowledge`, `/resolve`, `/close`, `/reopen`, `/assign-category`, `/correct-category` (keeps `PATCH /api/support-tickets/{id}` compatible).
  - Live staff WebSocket: `WS /api/ws/staff/tickets?token=<jwt>` (requires `Support Staff` or `Administrator`). **Note:** `SmartTheater/frontend/vite.config.js` dev proxy for `/api` needs `ws: true` so WebSocket upgrades forward cleanly during Vite dev.
- **Admin ML Ops & Dynamic Rules:**
  - `GET /api/admin/model/metrics`, `GET /api/admin/feedback/export?format=csv|jsonl`, `POST /api/admin/model/retrain` (promotes only if accuracy >= active), `GET/PUT /api/admin/rules` (YAML persisted + `RulesConfigVersion` audit history).

## Phase B6 Updates (Analytics Expansion & CSV Export)
- `GET /api/admin/analytics` and `GET /api/analytics/dashboard` now support `start_date` and `end_date` (ISO date/datetime) query parameters in addition to `days`.
- Added fields to `AdminAnalyticsResponse`: `revpas`, `escalated_tickets`, `total_tickets`, `staff_correction_rate`, `sla_compliance`, `routing_share`, `accuracy_trend`, `ticket_volume_by_category` (always covering the 6 canonical categories), and `date_range`.
- Added `GET /api/admin/analytics/export` streaming a CSV report covering summary KPIs, RevPAS, SLA compliance, routing split, 6-category ticket volume, and per-movie stats.

## Phase 10 Updates (Readiness, Rate Limits, Encryption & Customer Privacy)
- Added `GET /api/ready` readiness probe (`200` when DB, Redis, and SVM classifier are all ready; `503` otherwise).
- Added sliding/fixed-window rate limiting (`429 RATE_LIMITED` with `Retry-After`) on `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/support-tickets`, `POST /api/shows/{id}/seat-locks` (+ `/seats/lock`), `POST /api/bookings/{id}/payment-order`, and `POST /api/payments/verify`.
- `SupportTicket.raw_text` is encrypted at rest using Fernet (`TICKET_ENCRYPTION_KEY`) and automatically purged after `RAW_TEXT_RETENTION_DAYS` (default `90`).
- Added GDPR customer privacy endpoints: `GET /api/auth/me/export` and `DELETE /api/auth/me` (anonymizes PII & revokes active token).

## Post-Gap-Analysis Fixes (PostgreSQL Locking, WebSockets, Payments, Refunds, Privacy & CORS)
- **PostgreSQL Locking Fix (`POST /api/bookings`, `/payments/verify`):** Removed `joinedload` from `.with_for_update()` seat queries (`with_for_update(of=ShowSeat)`) so concurrent bookings on PostgreSQL never raise `500` on outer-join row locks.
- **Staff WebSocket (`WS /api/ws/staff/tickets`):** Bundled `uvicorn[standard]` (`websockets`) in `requirements.txt` and documented live push JSON frames in `docs/API.md`. **Note:** `vite.config.js` dev proxy needs `ws: true` on `/api` to forward WebSocket upgrades cleanly.
- **Payment Mode & Mock Pay:** `MOCK_PAYMENTS=true` always forces mock mode regardless of Razorpay keys in env. `POST /api/bookings/{id}/payment-order` returns `payment_mode` (`"mock"` | `"razorpay"`) and omits `key_id` (`null`) in mock mode. Added `POST /api/bookings/{id}/mock-pay` (`{"outcome": "success"|"failure"}`), returning `404` when `MOCK_PAYMENTS=false` or `ENV=production`.
- **Shows Date Filter:** `GET /api/movies/{id}/shows` now accepts `date` (matching `GET /api/movies`) and keeps `show_date` as a deprecated alias.
- **Customer Refund Visibility:** `BookingResponse` (`GET /api/bookings`, `GET /api/bookings/{id}`, `POST /api/bookings/{id}/cancel`) now includes `refund_request` (`id`, `status`, `amount`, `decided_at`, `reason`, `flagged_for_review`) and `cancellation_message` (`"Booking cancelled. Refund request is pending staff approval."` for paid cancellations). Added `GET /api/refund-requests/mine` for customers.
- **Account Management & Preferences:** Added `POST /api/auth/change-password` (verifies `current_password`, `bcrypt` cost 12, invalidates other sessions via `token_version` while keeping active caller via `grace_jti`), `GET`/`PUT /api/auth/me/preferences` (`preferred_city`, `preferred_language`, `favourite_genres`, `notify_email`, `notify_sms`, `notify_push`), and `POST /api/auth/me/export` alongside `GET /api/auth/me/export` (now including `preferences` and `refund_requests`).
- **Support Tickets Legacy Alias:** Added hidden `GET /api/support-tickets/all` compatibility alias forwarding to `/api/support-tickets/staff/all` so legacy `frontend/src/services/api.js` calls no longer hit `404`.
- **CORS & Error Envelope Consistency:** Exposed `X-Total-Count`, `X-Page`, `X-Page-Size`, `Retry-After`, and `X-Request-ID` in `CORSMiddleware`, and ensured `/api/ready` `503` responses also include the uniform `{"error": {"code", "message", "details"}}` envelope.

