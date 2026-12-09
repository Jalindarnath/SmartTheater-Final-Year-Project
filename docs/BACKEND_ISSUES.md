# Backend Issues Discovered During Frontend Integration (Steps 8–9)

1. ~~**`GET /api/refund-requests` omits booking & customer details; `GET /api/bookings/{booking_id}` blocks Staff cross-customer lookup**~~ (**RESOLVED**)
   - **Resolution Applied in Shared FastAPI Backend:**
     - `RefundRequestResponse` now includes `booking_reference`, `customer_name`, `customer_email`, `payment_status`, and `razorpay_payment_id` via eager-loaded `Booking.user` and `Booking.payment` in `SmartTheater/backend/app/api/routes/refunds.py`.
     - `GET /api/bookings/{booking_id}` in `SmartTheater/backend/app/api/routes/bookings.py` now allows `Support Staff` and `Administrator` roles to inspect any booking (including `payment` summary and customer info), alongside `GET /api/admin/bookings` and `GET /api/admin/payments`.
