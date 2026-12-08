# Backend Issues Discovered During Frontend Integration (Steps 8–9)

Recorded without modifying backend code, per task rules.

1. **`GET /api/refund-requests` omits booking & customer details; `GET /api/bookings/{booking_id}` blocks Staff cross-customer lookup**
   - **Observed (`SmartTheater/backend/app/schemas/__init__.py` `RefundRequestResponse`, `SmartTheater/backend/app/api/routes/bookings.py` `get_booking`):**
     - `GET /api/refund-requests` returns only `id`, `booking_id`, `amount`, `status`, `approved_by`, `reason`, `flagged_for_review`, `razorpay_refund_id`, `reviewed_at`, and `created_at`, with no `booking_reference`, `customer_name`, or `customer_email`.
     - `GET /api/bookings/{booking_id}` filters strictly by `Booking.user_id == current_user.id`, returning `404 Booking not found.` when `Support Staff` or `Administrator` attempts to look up a customer's booking from the refund approval queue.
   - **Impact on `/staff/refunds`:** Staff can approve/reject refunds using `PATCH /api/refund-requests/{refund_id}`, see `booking_id`, and see any future `booking_reference`/`customer_*` fields if added, but cannot resolve the customer's name/email/booking reference from the booking UUID across users until `GET /api/refund-requests` includes `booking` summary fields or `GET /api/bookings/{booking_id}` permits `Support Staff`/`Administrator`.

