# SmartTheater Frontend–Backend Alignment Gap Analysis

**Generated:** 2026-12-06  
**Scope:** Verification of live FastAPI backend (`SmartTheater/backend`, OpenAPI saved in [docs/openapi.json](openapi.json), live samples in `docs/api_samples/*.json`), complete audit of React frontend (`SmartTheater/frontend/src/**`) and UI prototype spec ([UI/full_pdf_analysis.txt](../UI/full_pdf_analysis.txt)).  
**Constraint respected:** Zero edits made to `SmartTheater/backend/` or `SmartTheater/frontend/`.

---

## 1. Executive Summary

| Frontend Category | Count | Details |
|---|---:|---|
| **Fully Wired Pages** | **0** | No page relies purely on live backend APIs without hardcoded fallbacks, broken payloads, or fake UI state |
| **Partly Wired Pages** | **4** | `HomePage` (calls `/movies`, merges `FALLBACK_MOVIES`, hardcodes recommendations), `MovieDetailsPage` (calls `/movies/{id}`, ignores `/shows` and hardcodes `demo-show-cinepolis-730`), `CheckoutPage` (calls `/bookings` with wrong keys and swallows errors), `SupportPage` (calls `/support-tickets` with wrong response fields + fake client-side AI preview + falls back to `#ST-1048`) |
| **Not Wired Pages** | **5** | `SeatSelectionPage`, `ConfirmationPage`, `MyBookingsPage`, `StaffWorkspacePage`, `AdminAnalyticsPage` render 100% static prototype data (some import `api` without calling it) |
| **Missing UI-Spec Pages** | **11** | Login, Register, Forgot Password, Reset Password, Profile & Settings, Search Results, Payment Failed/Retry, Payment Confirmation Interstitial, Dedicated Cancel Review & Refund Timeline, Seat Hold Expired, Empty/Error Views |
| **Backend-Only Modules (No UI)** | **8** | Admin Movies/Theaters/Screens/Shows/Seat-Block CRUD, Discount Codes CRUD, Staff Management, Refund Request Approval Queue, ML Ops (metrics/feedback export/retrain/rules), Staff Duty Notifications, GDPR Export/Delete, Category Correction/Audit Transitions |

---

## 2. Live Backend Inventory & "Backend issues"

Live server checked at `http://127.0.0.1:8000` -> `72` HTTP path+method endpoints across `59` OpenAPI paths (`docs/openapi.json`) plus `WS /api/ws/staff/tickets`.

### Verified Endpoint Summary (Checked Against Live `openapi.json` & Probes)
- **Health (`GET /api/health`, `GET /api/ready`)**: Public. Verified `200 OK` (`database.status: "connected"`, `redis_connected: true`, `ml_model_loaded: true`, `ml_model.version: "svm-platt-20261206034028"`). Sample: `docs/api_samples/health_ready.json`.
- **Auth (`POST /api/auth/register`, `/login`, `/logout`, `/forgot-password`, `/reset-password`; `GET/PATCH/DELETE /api/auth/me`, `GET /api/auth/me/export`)**: Roles strictly `Customer`, `Support Staff`, `Administrator`. `TokenResponse` returns both flat fields (`access_token`, `user_id`, `full_name`, `email`, `role`) and nested `user`. Sample: `docs/api_samples/auth_register_login.json`.
- **Movies & Shows (`GET /api/movies`, `GET /api/movies/{id}`, `GET /api/movies/{id}/shows?show_date=`, `GET /api/movies/search/semantic?q=&limit=`)**: Public. Verified 4 seeded movies and 11 upcoming shows on movie `0` with embedded `screen.theater` and `available_seats`. Sample: `docs/api_samples/movies_shows_seats.json`.
- **Seat Map & Locking (`GET /api/shows/{show_id}/seats`, `POST/DELETE /api/shows/{show_id}/seat-locks`, aliases `POST /seats/lock`, `POST /seats/unlock`)**: Seat statuses are strictly `Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked`. Locking requires Auth and accepts `{seat_ids: [UUID...]}`; returns `expires_at` (`600s`).
- **Bookings, Payments & Refunds (`POST/GET /api/bookings`, `GET /api/bookings/{id}`, `GET /api/bookings/{id}/ticket`, `POST /api/bookings/{id}/payment-order`, `POST /api/bookings/{id}/pay`, `POST /api/bookings/{id}/cancel`, `POST /api/payments/verify`, `POST /api/payments/webhook`, `GET /api/refund-requests`, `PATCH /api/refund-requests/{id}`)**: Customer-scoped (staff/admin for refund decisions & cross-customer booking read). Booking status: `Pending`, `Confirmed`, `Cancelled`, `Expired`.
- **Support Tickets & ML Ops (`POST /api/support-tickets?debug=`, `POST /api/support-tickets/preprocess`, `GET /api/support-tickets`, `GET /api/support-tickets/{id}`, `GET /api/support-tickets/staff/all`, `GET /api/support-tickets/staff/notifications`, `PATCH /api/support-tickets/{id}/{take,acknowledge,resolve,close,reopen,assign-category,correct-category}` + `PATCH /api/support-tickets/{id}`, `GET /api/admin/model/metrics`, `GET /api/admin/feedback/export`, `POST /api/admin/model/retrain`, `GET/PUT /api/admin/rules`)**: Strictly `Auto_Routed`, `Manual_Triage`, `In_Progress`, `Escalated`, `Resolved`, `Closed` (+ pipeline internal states `Submitted`, `PII_Sanitized`, `Classified`); priorities `P1-CRITICAL`..`P4-LOW`; 6 fixed categories. Samples: `docs/api_samples/tickets_customer_flow.json`, `docs/api_samples/tickets_staff_flow.json`.
- **Admin Ops & Analytics (`/api/admin/{movies,theaters,screens,shows,discount-codes,staff}`, `/api/admin/shows/{id}/seats/{seat_id}/{block,release}`, `GET /api/admin/analytics`, alias `GET /api/analytics/dashboard`, `GET /api/admin/analytics/export`)**: Staff/Admin (`Administrator` only for admin CRUD & staff/ML ops). Sample: `docs/api_samples/analytics_and_ml.json`.

### Backend issues (Observed During Live Testing — Do Not Fix Here)

1. **[P0 BUG] `POST /api/bookings` crashes with `500 INTERNAL_SERVER_ERROR` on live PostgreSQL**  
   - **Observed (`docs/api_samples/booking_payment_ticket_cancel.json`, `request_id: 5283d6cd-3d7f-409d-9601-048341119cf0`):** `psycopg.errors.FeatureNotSupported: FOR UPDATE cannot be applied to the nullable side of an outer join`.  
   - **Cause:** `app/api/routes/bookings.py` `create_booking` queries `ShowSeat` with `.options(joinedload(ShowSeat.seat))` (which emits `LEFT OUTER JOIN seats`) combined with `.with_for_update()`. PostgreSQL forbids `FOR UPDATE` on an outer join (SQLite ignored `.with_for_update()` in pytest).  
   - **Same pattern also affects:** `finalize_verified_payment` (`POST /api/payments/verify` and `POST /api/payments/webhook` in `bookings.py`)! This currently **blocks the live end-to-end PostgreSQL booking -> payment -> e-ticket -> cancel flow**.

2. **[P0 BUG] `WS /api/ws/staff/tickets` returns `404 Not Found` on real Uvicorn runtime**  
   - **Observed:** Connecting via WebSocket upgrade to `ws://127.0.0.1:8000/api/ws/staff/tickets?token=...` failed with `HTTP/1.1 404 Not Found`; server logged `WARNING: Unsupported upgrade request. No supported WebSocket library detected.`  
   - **Cause:** `SmartTheater/backend/requirements.txt` pins `uvicorn==0.55.0` without `websockets`, `wsproto`, or `uvicorn[standard]`. Works in ASGI `TestClient` tests, fails in real HTTP server.

3. **[P1 BUG] Text logging crashes with `ValueError: Formatting field not found in record: 'request_id'`**  
   - **Observed in `task-878.log`:** Every startup/background-sweep SQLAlchemy log emits `KeyError: 'request_id'` in `logging/__init__.py` because `app/utils/logging_config.py` attaches `_ReqFilter` only to pre-existing `root.handlers` before creating a new `StreamHandler` (and uvicorn loggers don't carry the filter in text mode).

4. **[P1 BUG / Contract Gap] `GET /api/support-tickets/all` returns `404` and has no alias**  
   - Frontend `src/services/api.js:99` calls `GET /api/support-tickets/all`. In the backend, `GET /support-tickets/{ticket_id}` matches `"all"` as a `ticket_id` and returns `404 Support ticket not found.` (`GET /support-tickets/staff/all` is the actual path).

5. **[P1 Contract / Docs Discrepancies]**  
   - **Query param name:** `GET /api/movies/{movie_id}/shows` expects `show_date`, whereas `GET /api/movies` uses `date` (`docs/API_CHANGES.md` omits `show_date`).
   - **Payment test keys vs `MOCK_PAYMENTS`:** `SmartTheater/backend/.env` sets `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` alongside `MOCK_PAYMENTS=true`. In `app/services/payment_service.py`, having non-empty Razorpay keys makes `_using_mock()` return `False` outside `TESTING=true`, causing live HTTP calls to Razorpay rather than offline mock mode even when `MOCK_PAYMENTS=true`.
   - **Legacy simulated pay endpoint:** `POST /api/bookings/{booking_id}/pay` still exists in `docs/openapi.json` alongside `/payment-order` + `/payments/verify`, but is undocumented in `docs/API.md`.
   - **Semantic search (`GET /api/movies/search/semantic`):** Returned `503 Service Unavailable` locally (`sentence-transformers` not installed in `.venv`); expected degraded response per spec.
   - **`docs/API_CHANGES.md` formatting:** Line 75 has a stray duplicate prefix `75.    -`.

---

## 3. Per-Page Frontend Inventory & Gap Matrix

> **Global Auth/Context Note:** `AuthContext.jsx` defines `DEMO_USERS` with roles `'customer'`, `'staff'`, `'admin'` (matching neither SRS `'Customer'`, `'Support Staff'`, `'Administrator'`), has NO real login/register UI (auto-logs in via `switchPersona`), swallows errors with an offline mock user object (`{ id: 'customer', role: 'customer' }`), and never calls `POST /api/auth/logout`. Notice `api.js` reads `errJson.detail || errJson.message`, whereas the backend returns `{"error": {"code", "message", "details"}}` — so every API error fails to extract `errJson.error.message` and stringifies/drops details!

### Summary Matrix (Implemented Pages)

| Page (Route) | Needed Endpoints | Currently Calls | Key Gaps | Fix Needed | Prio | Effort |
|---|---|---|---|---|---|---|
| **HomePage** (`/`, `/movies`) | `GET /api/movies`, `GET /api/movies/search/semantic` (optional w/ 503 fallback) | `api.getMovies()` (no params) | Hardcodes `FALLBACK_MOVIES` as initial state & merges `tag`/`certification`/`poster_url`; genre & search filters happen only client-side; `Recommendations` section hardcodes 2 cards (`The Last Orbit` & `The Wild Within` with hardcoded UUIDs & prices ₹220/₹200); `"View all movies"` & `"Advanced Filters"` buttons are no-ops; hero carousel dots static; trailer opens `youtube.com`; no loading/empty/error states | Remove `FALLBACK_MOVIES`; wire `q`, `genre`, `language`, `date` params to `GET /movies` + optional semantic search toggle; load movie-driven recommendations or `/movies`; handle loading skeletons & empty search state; use real `movie.trailer_url` & `movie.format` | **P1** | **M** |
| **MovieDetailsPage** (`/movie/:id`) | `GET /api/movies/{id}`, `GET /api/movies/{id}/shows?show_date=` | `api.getMovieDetail(id)` only | **Never calls `api.getMovieShows(id)`** (`api.js` has it, page doesn't call it!); hardcodes `DATES` (`16-21 Oct 2026`), hardcoded theaters (`Cinepolis Nexus Shantiniketan` & `PVR Phoenix Marketcity`), hardcoded showtimes (`10:45 AM`, `2:15 PM`, `7:30 PM`, `10:45 PM`), hardcoded prices `220`/`320`; `"Select seats"` sets `selectedShow.id = 'demo-show-cinepolis-730'` instead of real show UUID; reads `movie.synopsis` & `movie.credits` (backend returns `description` & `director`/`cast`!); Watchlist & Location buttons inactive; no "No showtimes available" empty state | Fetch `GET /movies/{id}/shows`, generate dynamic next-7-days tabs in IST, group shows by `show.screen.theater`, display real `available_seats`, `standard_price`, `premium_price`, pass real `show.id` UUID to `/booking/seats/${show.id}`, map `description` & `director`/`cast`, add empty-shows state | **P0** | **M** |
| **SeatSelectionPage** (`/booking/seats/:showId`) | `GET /api/shows/{showId}/seats`, `POST /api/shows/{showId}/seat-locks`, `DELETE /api/shows/{showId}/seat-locks` | **None** | Completely hardcoded 10x12 seat grid (`rows` A-K & hardcoded `bookedSet`); pre-selects `{ id: 'H7' }` (label string instead of backend seat UUID -> causes `422` in `POST /bookings`!); **never acquires Redis locks** before navigation; legend only shows 3 states (`Available`, `Selected`, `Booked`) missing `Locked_Temporary`, `Booking_Pending`, `Maintenance_Blocked`; header hardcodes movie/theater/Oct 16 date; timer starts client-side on first click instead of using `expires_at` from Redis lock API; no lock release on page unload / deselect / back navigation; no `409 unavailable_seats` / `503 Redis unavailable` / expired-hold handling | Fetch `GET /shows/{showId}/seats`, render dynamic rows/cols + `is_accessible` indicator + all 5 canonical states (`Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked`); store seat UUID `seat.id`; on Continue (or seat selection) call `POST /shows/{showId}/seat-locks`, sync countdown to server `expires_at`, release via `DELETE /seat-locks` on back/unmount, handle `409`/`503` and hold-expired modal | **P0** | **L** |
| **CheckoutPage** (`/booking/checkout`) | `POST /api/bookings`, `POST /api/bookings/{id}/payment-order`, `POST /api/payments/verify` | `api.createBooking(payload)` only | Uses wrong payload keys (`customer_email`, `customer_mobile`, `customer_name` instead of backend `contact_email`, `contact_mobile` -> `422`!); contact Email & Mobile inputs are **uncontrolled (`defaultValue`)**, so user edits are ignored; promo code hardcodes `'SMART50'` client-side instead of sending `discount_code` to `/bookings` (seeded codes are `SMART50` / `WELCOME20` / `IMAX100` validated server-side); **never calls `/bookings/{id}/payment-order` or `/payments/verify`**; silently catches errors and navigates to fake `/booking/confirmation/ST-261016-0842`; UPI Verify only checks `includes('@')`; no hold-expired block (`holdSecondsRemaining === 0`); hardcoded theater/date/fee sidebar | Use controlled inputs sending `contact_email`, `contact_mobile`, `discount_code`, UUID `show_id`, UUID `seat_ids[]`; guard missing selection / expired hold; call `POST /bookings` -> `POST /bookings/{id}/payment-order` -> open Razorpay Checkout (or explicit Mock Payment step) -> `POST /payments/verify`; route to Confirmation only after verified `Confirmed` response (or Payment Failed/Retry screen on failure) | **P0** | **L** |
| **ConfirmationPage** (`/booking/confirmation/:bookingId`) | `GET /api/bookings/{bookingId}`, `GET /api/bookings/{bookingId}/ticket` | **None** | Reads `location.state` with hardcoded fallback (`ST-261016-0842`, `The Last Orbit`, `Fri, 16 Oct 2026`, dummy SVG QR matrix!); **if user reloads URL or opens `/booking/confirmation/:id` directly, shows fake demo ticket**; never calls `GET /bookings/{bookingId}` or `GET /bookings/{bookingId}/ticket` (`qr_svg`, `qr_payload`, real `reference`, `total_amount`) | Fetch `GET /bookings/{bookingId}` and `GET /bookings/{bookingId}/ticket` using `:bookingId` param; render backend-returned `qr_svg` cleanly; display real IST showtime, `items` seat labels, fees, GST, discount, and `Contact support` passing real `booking.reference` | **P0** | **S** |
| **MyBookingsPage** (`/my-bookings`) | `GET /api/bookings?filter=...`, `GET /api/bookings/{id}/ticket`, `POST /api/bookings/{id}/cancel`, `GET /api/refund-requests` (customer refund visibility - see Note) | **None** | Completely hardcoded static ticket (`ST-261016-0842`), fake banner (`Booking confirmed`), fake tab counts `Upcoming (1)`, `Past (2)`, `Cancelled (1)`; clicking Cancel merely flips local `isCancelled = true` and falsely states `"Refund of ₹640 initiated"` (whereas backend `POST /bookings/{id}/cancel` creates a **`Pending` `RefundRequest`** requiring Staff/Admin approval!); empty/loading/error states absent except when `isCancelled` toggles; `"Get directions"` hardcodes Cinepolis | Fetch `GET /bookings?filter=upcoming\|past\|cancelled`; render list of real bookings + QR ticket modal/link (`GET /bookings/{id}/ticket`); enforce 2h cutoff UI notice from `show_datetime`; call `POST /bookings/{id}/cancel` on modal confirmation, display `409`/`400` cutoff errors cleanly, show `RefundRequest` status badge; pass real `reference` to `/support` | **P0** | **M** |
| **SupportPage** (`/support`) | `POST /api/support-tickets`, `GET /api/support-tickets`, `GET /api/support-tickets/{id}`, `GET /api/bookings` (dropdown), `POST /api/support-tickets/preprocess` (optional) | `api.submitTicket(payload)` only (never calls `api.getMyTickets()`) | Form pre-filled with demo `"Duplicate debit"` + `ST-261016-0842`; right card runs **100% fake client-side keyword `if/else` (`aiPreview`)** pretending to be the live ML model with non-canonical categories (`Payment & billing`, `Accessibility`, `Feedback`, `Booking issue`) & priorities (`High`, `Medium`, `Low`); reads `submitSuccess.predicted_category` instead of **`submitSuccess.category`** (renders blank when live API returns!); catches failure and fabricates `#ST-1048`; shows `"View in Staff Workspace Queue"` button even to Customers; **missing Customer Ticket History list & detail drawer** shown in UI spec (`UI/full_pdf_analysis.txt` lines 735-787) | Remove fake `aiPreview` client logic (either display real submission result or call `POST /support-tickets/preprocess` strictly as transparent preview without faking ML); clear default demo text; load user's bookings for optional `booking_id`/`related_booking_ref` selector; handle safety escalation `Escalated`/`P1-CRITICAL` alert banner cleanly; read `category`, `confidence`, `status`, `priority`, `assigned_department`, `sla_due_at`, `masked_text`, `summary`; add customer ticket history via `GET /api/support-tickets` & `GET /api/support-tickets/{id}`; fix role-gated staff button | **P0** | **M** |
| **StaffWorkspacePage** (`/staff/tickets`) | `GET /api/support-tickets/staff/all`, `GET /api/support-tickets/{id}`, `WS /api/ws/staff/tickets`, `GET /api/support-tickets/staff/notifications`, `PATCH /api/support-tickets/{id}/{take,acknowledge,resolve,close,reopen,assign-category,correct-category}` | **None** (`api` imported cleanly at line 2, never called; `api.js` itself calls wrong `/support-tickets/all`!) | **100% hardcoded prototype** (4 fake Oct 16 tickets, fake `24/8/6/94.2%` KPI cards, fake `11:10 AM` timestamps, fake attachments, fake pagination `1..6`); **"Reply to customer" does `alert(...)`**; status & dept dropdowns mutate only local React state; uses non-canonical labels (`Open`, `Assigned`, `In progress`, `High/Medium/Low`, `Payment & billing`, `Accessibility`, `Feedback`, `Booking issue`); **no role guard** (`Customer` can visit `/staff/tickets`); missing `Escalated` `P1-CRITICAL` alert / `acknowledge` workflow, `Manual_Triage` `/assign-category`, `/correct-category`, `/reopen`, `/close`, SLA countdown (`sla_due_at`, `sla_breached`), transition timeline, WebSocket real-time push, and notification bell drawer | Add `Support Staff` / `Administrator` route guard; fetch `GET /support-tickets/staff/all` with backend filters (`status`, `priority`, `category`, `department`, `search`, `mine_only`, `page`, `page_size`) + `GET /support-tickets/{id}` for drawer details (`transitions`, `activities`, `masked_text`, `entities`); wire action buttons to `/take`, `/acknowledge`, `/assign-category`, `/correct-category`, `/resolve` (with `staff_response`), `/close`, `/reopen` respecting valid transitions; display canonical states & `P1-CRITICAL`..`P4-LOW`; connect WebSocket `/api/ws/staff/tickets` + notifications bell | **P0** | **L** |
| **AdminAnalyticsPage** (`/admin/analytics`) | `GET /api/admin/analytics` (or `/api/analytics/dashboard`), `GET /api/admin/analytics/export`, plus Admin CRUD routes if keeping Movie Management table interactive | **None** | **100% hardcoded prototype** (`1,248`, `₹7,98,720`, `74%`, `48`, `94.2%`, Oct 10–16 chart paths, hardcoded SVG path coordinates, hardcoded 4-category bar `Billing 42%` / `Booking 28%` / `Theater 16%` / `Other 14%` — note `"Other"` violates fixed 6-category spec!); `"Export report"` calls `window.print()` instead of `GET /api/admin/analytics/export`; `"Add movie"` & `MoreHorizontal` buttons do nothing; **no role guard** (`Customer` can access `/admin/analytics`); ignores `ai_triage_accuracy === "insufficient data"` & `ai_triage_insufficient_data` | Add `Administrator`/`Support Staff` route guard; fetch `GET /admin/analytics?start_date=&end_date=`; render dynamic `booking_trend`, `movie_stats`, `revpas`, `routing_share`, `sla_compliance`, `staff_correction_rate`, `accuracy_trend`, and **all 6 canonical categories** from `ticket_volume_by_category`; handle `ai_triage_insufficient_data === true` gracefully; wire CSV Export button to `/api/admin/analytics/export`; wire `"Add movie"` to Admin Operations page/modal | **P1** | **M** |

*(Navbar & Supporting Components Audit: `Navbar.jsx` lines 470, 489, 508 compare `user?.role === 'customer' | 'staff' | 'admin'` — always evaluates false against live SRS roles `'Customer'`, `'Support Staff'`, `'Administrator'`; Staff & Admin links appear in dropdown for all users including customers; Footer Privacy/Terms links point to `#privacy`/`#terms` anchors.)*

---

## 4. Cross-Cutting Issues

1. **API Base URL, WebSocket URL & Vite Dev Proxy**
   - `src/services/api.js` hardcodes `const BASE_URL = '/api'`; should use `import.meta.env.VITE_API_BASE_URL || '/api'` plus `VITE_WS_BASE_URL`.
   - `SmartTheater/frontend/vite.config.js` proxies `'/api'` without `ws: true`; Vite will fail to proxy `/api/ws/staff/tickets` during local `npm run dev` unless `ws: true` is configured (or `VITE_WS_BASE_URL` targets backend directly).

2. **Uniform Error Parsing & HTTP Status Handling (`api.js`)**
   - Live backend returns `{"error": {"code", "message", "details"}}` (`app/utils/errors.py`), NOT FastAPI's default `{"detail": ...}`.
   - `api.js` checks `errJson.detail || errJson.message`, which misses `errJson.error.message` and throws an unhelpful JSON string or `'API request failed'`.
   - Missing global handling for:
     - `401 UNAUTHORIZED` -> clear stale token & prompt login (currently `AuthContext` silently stays broken or mocks offline persona).
     - `403 FORBIDDEN` -> access denied screen instead of crashing or showing mock data.
     - `409 CONFLICT` / `INVALID_STATE_TRANSITION` -> surface `error.details.unavailable_seats` (seat selection) and state-machine allowed edges (staff workspace).
     - `422 VALIDATION_ERROR` -> map `error.details.errors[]` field-level validation errors onto forms.
     - `423 LOCKED` -> account lockout countdown/notice on login.
     - `429 RATE_LIMITED` -> read `Retry-After` header and surface cooldown message.
     - `503 SERVICE_UNAVAILABLE` -> graceful Redis-down warning on seat selection & semantic-search-unavailable banner on movie discovery.

3. **Pagination Header Handling**
   - Backend list endpoints (`GET /movies`, `/bookings`, `/support-tickets`, `/support-tickets/staff/all`, `/refund-requests`, `/admin/staff`, `/admin/shows`, `/admin/discount-codes`) return JSON arrays cleanly and put totals in headers: `X-Total-Count`, `X-Page`, `X-Page-Size`.
   - `api.js` calls `return response.json()`, discarding pagination headers completely. A paginated helper (`requestWithMeta`) is needed for Staff Queue, My Bookings, and Admin tables.

4. **Auth Token Lifecycle, Roles & Removal of Offline Persona Spoofing**
   - `AuthContext.jsx` automatically logs in as `arjun.shah@gmail.com` on page load (`useEffect`), uses lowercase `'customer'|'staff'|'admin'` instead of `'Customer'|'Support Staff'|'Administrator'`, and creates fake offline users on login error.
   - Must support real JWT sign-in/register/logout (`POST /auth/logout` token revocation + clearing `localStorage`), validate token on mount with `GET /auth/me`, guard routes via `<ProtectedRoute roles={[...]} />`, and keep the Demo Persona Switcher strictly gated to explicit dev mode (`import.meta.env.DEV`) or Login screen quick-fill buttons.

5. **Canonical Enums & Domain Vocabulary Alignment**
   - Seat statuses: `Available`, `Locked_Temporary`, `Booking_Pending`, `Booked`, `Maintenance_Blocked`
   - Ticket statuses: `Submitted`, `PII_Sanitized`, `Classified`, `Auto_Routed`, `Manual_Triage`, `In_Progress`, `Escalated`, `Resolved`, `Closed` (NO `Open` or `Assigned`)
   - Ticket categories: exact 6 `Booking`, `Discounts`, `Payment`, `Refund`, `Seating`, `Technical Issues` (NO `Payment & billing`, `Accessibility`, `Feedback`, `Booking issue`, `Other`, or `Safety/Emergency`)
   - Priorities: `P1-CRITICAL`, `P2-HIGH`, `P3-MEDIUM`, `P4-LOW` (NO `High`, `Medium`, `Low`)
   - Roles: `Customer`, `Support Staff`, `Administrator`

6. **Date/Time (IST) & Currency (INR) Formatting**
   - Backend returns ISO 8601 timezone-aware timestamps (e.g. `2026-12-06T20:52:41+05:30` or `Z`), not hardcoded `"16 Oct 2026"` / `"10:42 AM"` strings.
   - Add centralized `src/utils/formatters.js` (`Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ... })` and `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`).

7. **Seat Hold Lifecycle (`BookingContext.jsx` & `SeatSelectionPage.jsx`)**
   - Current countdown hardcodes `600s` locally from first seat toggle and **never calls Redis locks** or releases locks on navigation.
   - Fix: Acquire locks atomically when user proceeds from SeatSelection (or on selection), store `expiresAt` (`Date.parse(lockRes.expires_at)`) in `BookingContext`, compute remaining seconds against `expiresAt - Date.now()`, redirect to Seat Hold Expired view at `<= 0`, and call `DELETE /api/shows/{showId}/seat-locks` if user cancels/backs out or closes tab before `Booking_Pending`.

8. **Payment Integration (Razorpay Checkout Script vs Mock Mode)**
   - `index.html` / `package.json` does not load Razorpay Checkout (`https://checkout.razorpay.com/v1/checkout.js`).
   - Backend `POST /bookings/{id}/payment-order` returns `{ razorpay_order_id, amount_paise, currency, key_id, is_mock }`.
   - Frontend must support both:
     - When `is_mock === false`: dynamically load `checkout.razorpay.com/v1/checkout.js`, open Razorpay modal with `key: key_id, order_id: razorpay_order_id`, pass `(razorpay_order_id, razorpay_payment_id, razorpay_signature)` to `POST /payments/verify`.
     - When `is_mock === true`: render an explicit "Simulated Razorpay Payment" confirmation dialog (and note: to complete `POST /payments/verify` cleanly in offline demo mode without embedding secrets in the client, confirm if `MOCK_PAYMENTS=true` uses an explicit demo/verify helper or `POST /bookings/{id}/pay` fallback—or generate/fetch test verification via a backend dev helper? **Flagged risk:** `POST /payments/verify` always requires an HMAC-SHA256 `razorpay_signature` signed with `_MOCK_KEY_SECRET`, and a browser frontend cannot safely know server HMAC secrets!).

9. **Real-Time Updates (`WebSocket` + Polling Fallback)**
   - `StaffWorkspacePage` displays `"● Live data"` badge statically while using static data. Should connect to `/api/ws/staff/tickets?token=<jwt>` once Uvicorn WebSocket dependency is fixed, handle reconnect backoff, and fall back to periodic `GET /api/support-tickets/staff/all` polling.

---

## 5. UI Spec Screens Not Yet Built

From [UI/full_pdf_analysis.txt](../UI/full_pdf_analysis.txt) Sections 02–06:

| Screen / View in Figma Spec | Spec Location | Required Backend APIs | Priority |
|---|---|---|---|
| **Login Page** (`/login`) | Sec 04 (lines 788–814) | `POST /api/auth/login`, `GET /api/auth/me` (show lockout message on `423`, invalid creds on `401`) | **P0** |
| **Registration Page** (`/register`) | Sec 04 (lines 815–837) | `POST /api/auth/register` (full name, email, mobile `^\+?\d{7,15}$`, strong password, role `Customer`) | **P0** |
| **Forgot Password Page** (`/forgot-password`) | Sec 04 (lines 838–864) | `POST /api/auth/forgot-password` (neutral privacy-preserving message + email validation) | **P1** |
| **Reset Password Page** (`/reset-password?token=`) | Sec 04 (lines 865–891) | `POST /api/auth/reset-password` (`{ token, new_password }`) | **P1** |
| **Profile & Settings Page** (`/profile`) | Sec 03 (lines 679–734) | `GET /api/auth/me`, `PATCH /api/auth/me`, `POST /api/auth/logout`, `GET /api/auth/me/export`, `DELETE /api/auth/me` *(Note: Cinema/Notification prefs & Change Password while logged in have no dedicated backend endpoints yet—see Risks)* | **P1** |
| **Movie Search & Advanced Filter Page** (`/movies/search` or integrated) | Sec 03 (lines 647–678) | `GET /api/movies?q=&genre=&language=&date=&screen=`, `GET /api/movies/search/semantic?q=` + Empty "No movies match" view | **P1** |
| **Seat Selection Empty & Seat Hold Expired Screen** | Sec 05 (lines 893–910) | `DELETE /api/shows/{id}/seat-locks`, re-fetch `GET /api/shows/{id}/seats` | **P0** |
| **Checkout Validation & Payment Failed / Retry Screen** | Sec 05 (lines 911–920, 603–645) | Re-try `POST /api/bookings/{id}/payment-order` + `POST /api/payments/verify` while lock held; handle `flagged_for_refund_review` late-payment response | **P0** |
| **Payment Success Interstitial Screen** (optional step before ticket) | Sec 02 (lines 573–602) | Response from `POST /api/payments/verify` -> links to `GET /api/bookings/{id}/ticket` | **P2** |
| **Dedicated Cancellation Review & Refund Tracking View** | Sec 02 (lines 487–571) | `POST /api/bookings/{id}/cancel`, `GET /api/bookings/{id}` (Note: Customer-accessible `RefundRequest` status endpoint is needed for live `RF-...` refund tracking!) | **P1** |
| **Customer Ticket History & Conversation View** (integrated into `/support`) | Sec 03 (lines 735–787) | `GET /api/support-tickets`, `GET /api/support-tickets/{id}`, filter `Auto_Routed`/`Manual_Triage`/`In_Progress`/`Escalated`/`Resolved`/`Closed` | **P0** |
| **Movie Details "No Showtimes Available" State** | Sec 06 (lines 967–972) | `GET /api/movies/{id}/shows` returning `[]` for selected date | **P1** |
| **Access Denied (`403`) & Not Found (`404`) Pages** | General / Spec 05–06 | Client-side route guards & invalid `:id` `404` responses | **P1** |

---

## 6. Backend Capabilities With No UI Yet

| Backend Feature & Endpoints | Required Role | Suggested Frontend Route | Priority |
|---|---|---|---|
| **Admin Movie CRUD** (`POST/PATCH/DELETE /api/admin/movies`) | `Administrator` | `/admin/movies` (or drawer on `/admin/analytics` Movie Management table) | **P1** |
| **Admin Theater & Screen/Layout CRUD** (`GET/POST /api/admin/theaters`, `GET/POST/PATCH/DELETE /api/admin/screens`) | `Administrator` | `/admin/theaters` | **P1** |
| **Admin Show Scheduling & Maintenance Seat Blocking** (`GET/POST/PATCH/DELETE /api/admin/shows`, `PATCH /api/admin/shows/{id}/seats/{seat_id}/block\|release`) | `Administrator` | `/admin/shows` | **P1** |
| **Admin Discount Codes CRUD** (`GET/POST/PATCH/DELETE /api/admin/discount-codes`) | `Administrator` | `/admin/discounts` | **P1** |
| **Refund Request Approval Queue** (`GET /api/refund-requests`, `PATCH /api/refund-requests/{id}`) | `Support Staff` / `Administrator` | `/staff/refunds` | **P0** |
| **Admin Staff & Role Management** (`GET/POST/PATCH /api/admin/staff`) | `Administrator` | `/admin/staff` | **P1** |
| **Admin ML Ops & Dynamic Rules** (`GET /api/admin/model/metrics`, `GET /api/admin/feedback/export`, `POST /api/admin/model/retrain`, `GET/PUT /api/admin/rules`) | `Administrator` | `/admin/ml-ops` | **P2** |
| **Staff Duty Notifications Bell Drawer** (`GET /api/support-tickets/staff/notifications`) | `Support Staff` / `Administrator` | `StaffWorkspacePage` header bell + WS push | **P1** |
| **Staff Category Assign / Correct & Audit Timeline** (`PATCH /assign-category`, `PATCH /correct-category`, `transitions`, `activities`) | `Support Staff` / `Administrator` | `StaffWorkspacePage` right insights drawer | **P0** |
| **GDPR Data Export & Account Deletion** (`GET /api/auth/me/export`, `DELETE /api/auth/me`) | Authenticated User | `/profile` (`Account settings` section) | **P2** |

---

## 7. End-to-End User Journeys (Exact API Sequences)

### Journey A: Customer Movie Booking & Payment
1. `GET /api/auth/me` (verify JWT; if `401`, redirect `/login` -> `POST /api/auth/login` or `POST /api/auth/register`).
2. `GET /api/movies?q=...&genre=...&language=...` (plus optional `GET /api/movies/search/semantic?q=...`).
3. `GET /api/movies/{movieId}` + `GET /api/movies/{movieId}/shows?show_date=YYYY-MM-DD`.
4. `GET /api/shows/{showId}/seats` -> render 5-state seat map using UUID `seat.id`.
5. `POST /api/shows/{showId}/seat-locks` `{ seat_ids: [seatUUIDs...] }` -> save `expires_at`; handle `409` (`unavailable_seats`) or `503`.
6. *(If user leaves or cancels before payment order)*: `DELETE /api/shows/{showId}/seat-locks` `{ seat_ids }`.
7. `POST /api/bookings` `{ show_id, seat_ids, contact_email, contact_mobile, payment_method, upi_id?, discount_code? }` -> returns `BookingResponse` (`Pending`, server-computed totals).
8. `POST /api/bookings/{bookingId}/payment-order` -> returns `{ razorpay_order_id, amount_paise, key_id, is_mock }`.
9. Complete Razorpay Checkout (`is_mock=false`) or Mock confirmation (`is_mock=true`).
10. `POST /api/payments/verify` `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` -> confirms booking & releases Redis locks (or handles `flagged_for_refund_review: true`).
11. Navigate `/booking/confirmation/{bookingId}` -> `GET /api/bookings/{bookingId}` + `GET /api/bookings/{bookingId}/ticket` (`qr_svg`, `qr_payload`).

### Journey B: Booking Cancellation & Refund Request
1. `GET /api/bookings?filter=upcoming` -> render active `Confirmed` booking.
2. User clicks Cancel & confirms -> `POST /api/bookings/{bookingId}/cancel` -> creates `Pending` `RefundRequest` (enforces 2h showtime cutoff; `400` if past cutoff).
3. Refresh `GET /api/bookings?filter=cancelled` -> booking shows `Cancelled` + refund pending notice.
4. Staff/Admin opens Refund Queue -> `GET /api/refund-requests?status=Pending`.
5. Staff/Admin clicks Approve/Reject -> `PATCH /api/refund-requests/{refundId}` `{ action: "approve" | "reject", note? }` -> triggers Razorpay/mock refund (`razorpay_refund_id`).

### Journey C: Customer Support Ticket (Normal & Safety-Critical)
1. Optional pre-fill bookings dropdown: `GET /api/bookings`.
2. Customer fills Subject, Description, optional Booking Reference. *(Optional preview: `POST /api/support-tickets/preprocess` showing masked text only.)*
3. Submit: `POST /api/support-tickets` `{ subject, description, related_booking_ref?, booking_id?, customer_name?, customer_email? }`.
   - **Normal case (`confidence >= 0.75` or `< 0.75`)**: returns `status: "Auto_Routed"` (or `"Manual_Triage"` with `needs_staff_confirmation: true`), `category` from the 6 canonical values, `priority` `P2-HIGH`/`P3-MEDIUM`/`P4-LOW`, `sla_due_at`, `masked_text`, `summary`, `sentiment`, `entities`.
   - **Safety case** (e.g. smoke/sparks/fire/injury): returns `safety_critical: true`, `status: "Escalated"`, `priority: "P1-CRITICAL"`, `assigned_department: "Theater Operations"`, `sla_due_at` = +5 min, and broadcasts `ticket.safety_escalated` via WebSocket.
4. Customer tracks history via `GET /api/support-tickets` and `GET /api/support-tickets/{id}` (renders `transitions`, `activities`, `staff_response`).

### Journey D: Staff Triage, Escalation Acknowledgement & Resolution
1. Connect `WS /api/ws/staff/tickets?token=<jwt>` (plus fallback poll).
2. Load sorted queue: `GET /api/support-tickets/staff/all?page=1&page_size=20` (`P1-CRITICAL` first, shortest SLA remaining).
3. Load unread alerts: `GET /api/support-tickets/staff/notifications?unread_only=true`.
4. Open ticket details: `GET /api/support-tickets/{id}`.
5. Execute state workflow transitions:
   - If `Escalated`: `PATCH /api/support-tickets/{id}/acknowledge` -> `In_Progress` (marks notifications read).
   - If `Manual_Triage`: `PATCH /api/support-tickets/{id}/assign-category` `{ category, reason }` -> `Auto_Routed` (+ writes `FeedbackLog`), then `PATCH /take` -> `In_Progress`.
   - If wrong ML category: `PATCH /api/support-tickets/{id}/correct-category` `{ category, reason }` -> updates `confirmed_category` + department (+ `FeedbackLog`).
   - Claim: `PATCH /api/support-tickets/{id}/take` -> `In_Progress`.
   - Resolve with reply: `PATCH /api/support-tickets/{id}/resolve` `{ staff_response, note }` -> `Resolved`.
   - Follow-up: `PATCH /api/support-tickets/{id}/close` (`Resolved -> Closed`) or `/reopen` (`Resolved -> In_Progress`).

### Journey E: Admin Analytics & CSV Export
1. Route guard confirms `role === 'Administrator'` (or `'Support Staff'` for read analytics).
2. `GET /api/admin/analytics?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` -> renders KPIs (`total_bookings`, `net_revenue`, `average_occupancy`, `revpas`, `open_support_tickets`, `escalated_tickets`), `booking_trend` chart, `movie_stats` bars/table, `ticket_volume_by_category` (6 bars), `routing_share`, `sla_compliance`, `ai_triage_accuracy` (showing explicit "Insufficient data (<5 reviewed tickets)" state when flagged), `staff_correction_rate`, and `sentiment_distribution`.
3. Click "Export report" -> authenticated download from `GET /api/admin/analytics/export?start_date=...&end_date=...` (Blob CSV download).

---

## 8. Ordered Frontend Implementation Plan

> Prerequisite before live testing Booking/WebSockets end-to-end: resolve Backend Issues #1 (`with_for_update` + `joinedload` in `bookings.py`) and #2 (`uvicorn[standard]`/`websockets` in `requirements.txt`) first in a small backend bugfix task.

| Step | Task | Files to Touch | Acceptance Check |
|---:|---|---|---|
| **1** | **Central API client, error mapper, pagination & env config** | `SmartTheater/frontend/vite.config.js`, `src/services/api.js`, `.env.example` (frontend), `src/utils/formatters.js` | `api.js` reads `error.message`/`error.code`/`error.details`, exposes pagination headers, passes auth header, supports `ws: true` in Vite proxy; IST & INR formatters tested |
| **2** | **Real AuthContext, Route Guards & Auth Pages (Login, Register, Forgot/Reset Password)** | `src/contexts/AuthContext.jsx`, `src/App.jsx`, `src/components/Navbar.jsx`, new `src/pages/{LoginPage,RegisterPage,ForgotPasswordPage,ResetPasswordPage}.jsx`, new `src/components/ProtectedRoute.jsx` | Users can register, login, logout (`/auth/logout`), lock after 5 attempts (`423`), reset password; SRS roles `'Customer'\|'Support Staff'\|'Administrator'` enforced in Navbar & routes; offline mock user removed |
| **3** | **Customer Profile, Settings & Privacy Page** | `src/pages/ProfilePage.jsx`, `src/App.jsx`, `src/services/api.js` | User can view/edit `full_name` & `mobile` (`PATCH /auth/me`), export personal JSON (`GET /auth/me/export`), and trigger confirmed account anonymization (`DELETE /auth/me`) |
| **4** | **Movies Discovery, Semantic Search & Movie Details Showtimes** | `src/pages/HomePage.jsx`, `src/pages/MovieDetailsPage.jsx`, `src/services/api.js` | `HomePage` removes `FALLBACK_MOVIES`, passes query filters to `GET /movies` + optional semantic search (`503` banner fallback); `MovieDetailsPage` fetches `GET /movies/{id}/shows?show_date=`, groups by theater, renders "No showtimes" empty state, navigates with real `show.id` UUID |
| **5** | **Atomic Redis Seat Selection, Hold Countdown & Expired Recovery** | `src/contexts/BookingContext.jsx`, `src/pages/SeatSelectionPage.jsx`, `src/services/api.js` | `SeatSelectionPage` renders all 5 SRS seat states from `GET /shows/{id}/seats`, uses seat UUIDs, acquires `POST /seat-locks`, syncs countdown to `expires_at`, releases locks via `DELETE /seat-locks` on back/unmount, handles `409`/`503` and hold-expiry modal |
| **6** | **Checkout, Razorpay/Mock Payment & Failed Retry Flow** | `src/pages/CheckoutPage.jsx`, `src/services/api.js`, `index.html` | Controlled email/mobile/discount inputs; `POST /bookings` -> `POST /payment-order` -> Razorpay checkout (or mock flow) -> `POST /payments/verify`; displays failure/retry banner & handles late-payment refund notice without fake confirmation |
| **7** | **E-Ticket Confirmation, My Bookings & Cancellation Flow** | `src/pages/ConfirmationPage.jsx`, `src/pages/MyBookingsPage.jsx`, `src/services/api.js` | Direct reload on `/booking/confirmation/:id` loads `GET /bookings/{id}` & `/ticket` QR SVG; `MyBookingsPage` loads Upcoming/Past/Cancelled tabs from `GET /bookings?filter=`, executes `POST /bookings/{id}/cancel`, shows `Pending` refund notice |
| **8** | **Support Hub (Real Submission, Safety Banner, Customer Ticket History)** | `src/pages/SupportPage.jsx`, `src/services/api.js` | Removes client-side fake ML logic; links real customer bookings; submits to `POST /support-tickets`; displays canonical category/priority/status/SLA (`Escalated` `P1-CRITICAL` banner for safety); adds customer ticket history & detail timeline (`GET /support-tickets`, `/{id}`) |
| **9** | **Staff Ticket Workspace & Refund Request Queue + Live WebSocket** | `src/pages/StaffWorkspacePage.jsx`, new `src/pages/StaffRefundsPage.jsx`, `src/services/api.js` | Uses `/support-tickets/staff/all` with pagination & P1/SLA sorting; connects `WS /api/ws/staff/tickets` + notifications bell; full state action buttons (`take`, `acknowledge`, `assign-category`, `correct-category`, `resolve`, `close`, `reopen`) & `409` guard; Staff Refund Request approval UI |
| **10** | **Admin Analytics (Live Charts + CSV Export) & Admin Operations Suite** | `src/pages/AdminAnalyticsPage.jsx`, new `src/pages/{AdminOperationsPage,AdminStaffPage,AdminMlOpsPage}.jsx`, `src/App.jsx`, `src/services/api.js` | All KPIs, RevPAS, 6-category bars, SLA compliance, dynamic chart & CSV export wired; Admin CRUD pages for movies, theaters/screens, shows, seat blocking, discount codes, staff management, ML retrain & rules YAML |

