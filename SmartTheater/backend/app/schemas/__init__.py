"""
Pydantic schemas for request validation and response serialization.

Schemas are grouped by domain. Each domain has:
  Base     – shared fields
  Create   – fields accepted on POST (input)
  Update   – fields accepted on PATCH (partial update)
  Response – fields returned in API responses (output)

Sensitive fields (passwords, raw card data) are NEVER included in response schemas.
"""

from __future__ import annotations
from datetime import datetime
from typing import Any, Optional, List
from pydantic import BaseModel, EmailStr, Field, field_validator
import re


# ══════════════════════════════════════════════════════════════
# AUTH / USER
# ══════════════════════════════════════════════════════════════

class UserRegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    password: str = Field(..., min_length=8)
    role: Optional[str] = "customer"   # Only "customer" allowed via public endpoint


class UserLoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenUserPayload(BaseModel):
    user_id: str
    full_name: str
    email: str
    role: str
    theater_id: Optional[str] = None
    theater_name: Optional[str] = None
    theater_slug: Optional[str] = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: str
    full_name: str
    email: str
    role: str
    theater_id: Optional[str] = None
    theater_name: Optional[str] = None
    theater_slug: Optional[str] = None
    user: TokenUserPayload


class UserResponse(BaseModel):
    id: str
    full_name: str
    email: str
    mobile: Optional[str]
    role: str
    theater_id: Optional[str] = None
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class UserProfileUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=120)
    mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=10)
    new_password: str = Field(..., min_length=8)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8)
    invalidate_other_sessions: bool = True


class UserPreferencesPayload(BaseModel):
    preferred_city: str = Field("Nashik", min_length=1, max_length=80)
    preferred_language: str = Field("English", min_length=1, max_length=60)
    favourite_genres: List[str] = Field(default_factory=list)
    notify_email: bool = True
    notify_sms: bool = False
    notify_push: bool = False


class StaffCreateRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    password: str = Field(..., min_length=8)
    role: str = Field("Support Staff")
    theater_id: Optional[str] = None


class StaffUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=120)
    mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    password: Optional[str] = Field(None, min_length=8)
    is_active: Optional[bool] = None
    role: Optional[str] = None
    theater_id: Optional[str] = None


class AdminCustomerResponse(BaseModel):
    id: str
    full_name: str
    email: str
    mobile: Optional[str] = None
    role: str
    is_active: bool
    created_at: datetime
    bookings_count: int = 0
    total_spent: float = 0.0
    tickets_count: int = 0
    last_booking_at: Optional[datetime] = None
    is_repeat_customer: bool = False
    favorite_genre: Optional[str] = None


class CustomerUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=120)
    mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    is_active: Optional[bool] = None


# ══════════════════════════════════════════════════════════════
# MOVIES
# ══════════════════════════════════════════════════════════════

class MovieResponse(BaseModel):
    id: str
    theater_id: Optional[str] = None
    title: str
    description: Optional[str]
    genre: Optional[str]
    language: str
    duration_minutes: int
    release_date: Optional[str] = None
    rating: Optional[float]
    rating_count: Optional[int]
    certification: Optional[str]
    director: Optional[str]
    cast: Optional[str]
    format: Optional[str]
    poster_url: Optional[str]
    banner_url: Optional[str] = None
    trailer_url: Optional[str]
    showing_status: str = "now_showing"
    is_active: bool
    critics_choice: bool

    model_config = {"from_attributes": True}


class SemanticMovieResponse(MovieResponse):
    score: float


class MovieCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    genre: Optional[str] = None
    language: str = Field("English", min_length=2, max_length=50)
    duration_minutes: int = Field(..., gt=0, le=600)
    release_date: Optional[str] = None
    rating: Optional[float] = Field(None, ge=0.0, le=10.0)
    rating_count: Optional[int] = Field(0, ge=0)
    certification: Optional[str] = None
    director: Optional[str] = None
    cast: Optional[str] = None
    format: Optional[str] = None
    poster_url: Optional[str] = None
    banner_url: Optional[str] = None
    trailer_url: Optional[str] = None
    showing_status: str = Field("now_showing", pattern=r"^(now_showing|upcoming)$")
    is_active: bool = True
    critics_choice: bool = False
    theater_id: Optional[str] = None


class MovieUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    genre: Optional[str] = None
    language: Optional[str] = None
    duration_minutes: Optional[int] = Field(None, gt=0, le=600)
    release_date: Optional[str] = None
    rating: Optional[float] = Field(None, ge=0.0, le=10.0)
    rating_count: Optional[int] = Field(None, ge=0)
    certification: Optional[str] = None
    director: Optional[str] = None
    cast: Optional[str] = None
    format: Optional[str] = None
    poster_url: Optional[str] = None
    banner_url: Optional[str] = None
    trailer_url: Optional[str] = None
    showing_status: Optional[str] = Field(None, pattern=r"^(now_showing|upcoming)$")
    is_active: Optional[bool] = None
    critics_choice: Optional[bool] = None


# ══════════════════════════════════════════════════════════════
# THEATERS & SHOWS
# ══════════════════════════════════════════════════════════════

class TheaterResponse(BaseModel):
    id: str
    name: str
    slug: Optional[str] = None
    location: str
    city: str = "Nashik"
    distance_km: Optional[float] = None
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    description: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    website_url: Optional[str] = None
    facilities: Optional[List[str]] = None
    operating_hours: Optional[str] = None
    brand_color: Optional[str] = None
    status: str = "Active"
    is_active: bool = True

    model_config = {"from_attributes": True}


class ScreenResponse(BaseModel):
    id: str
    screen_number: int
    screen_format: Optional[str]
    total_rows: int = 10
    total_cols: int = 12
    theater: TheaterResponse

    model_config = {"from_attributes": True}


class TheaterCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    slug: Optional[str] = Field(None, max_length=160)
    location: str = Field(..., min_length=2, max_length=200)
    city: str = Field("Nashik", min_length=2, max_length=100)
    distance_km: Optional[float] = Field(None, ge=0.0)
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    description: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    website_url: Optional[str] = None
    facilities: Optional[List[str]] = None
    operating_hours: Optional[str] = None
    brand_color: Optional[str] = None


class TheaterUpdateRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=200)
    slug: Optional[str] = Field(None, max_length=160)
    location: Optional[str] = Field(None, min_length=2, max_length=200)
    city: Optional[str] = Field(None, min_length=2, max_length=100)
    distance_km: Optional[float] = Field(None, ge=0.0)
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    description: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_email: Optional[str] = None
    website_url: Optional[str] = None
    facilities: Optional[List[str]] = None
    operating_hours: Optional[str] = None
    brand_color: Optional[str] = None
    is_active: Optional[bool] = None


class TheaterStatusUpdateRequest(BaseModel):
    status: str = Field(..., pattern=r"^(Active|Pending|Suspended)$")
    is_active: Optional[bool] = None


class TheaterRegisterRequest(BaseModel):
    theater_name: str = Field(..., min_length=2, max_length=200)
    location: str = Field(..., min_length=2, max_length=200)
    city: str = Field("Nashik", min_length=2, max_length=100)
    contact_phone: Optional[str] = None
    contact_email: Optional[EmailStr] = None
    description: Optional[str] = None
    website_url: Optional[str] = None
    operating_hours: Optional[str] = None
    facilities: Optional[List[str]] = None
    brand_color: Optional[str] = "#00d4ff"
    owner_name: str = Field(..., min_length=2, max_length=120)
    owner_email: EmailStr
    owner_mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    owner_password: str = Field(..., min_length=8)


class ScreenCreateRequest(BaseModel):
    theater_id: Optional[str] = None
    screen_number: int = Field(..., ge=1)
    screen_format: Optional[str] = "2D"
    total_rows: int = Field(8, ge=1, le=20)
    total_cols: int = Field(10, ge=1, le=30)
    premium_rows: List[str] = Field(default_factory=lambda: ["F", "G", "H", "J", "K"])
    recliner_rows: List[str] = Field(default_factory=list)


class ScreenUpdateRequest(BaseModel):
    screen_number: Optional[int] = Field(None, ge=1)
    screen_format: Optional[str] = None


class ShowCreateRequest(BaseModel):
    movie_id: str
    screen_id: str
    show_datetime: datetime
    standard_price: float = Field(220.0, gt=0)
    premium_price: float = Field(320.0, gt=0)
    platinum_price: float = Field(450.0, gt=0)
    weekend_multiplier: float = Field(1.0, ge=0.5, le=5.0)
    convenience_fee: float = Field(40.0, ge=0)
    gst_rate: float = Field(0.18, ge=0, le=1)
    cancellation_cutoff_hours: int = Field(2, ge=0)
    buffer_minutes: int = Field(15, ge=0, le=180)
    booking_open_at: Optional[datetime] = None
    booking_close_at: Optional[datetime] = None
    show_status: str = Field("Active", pattern=r"^(Scheduled|Active|Cancelled|Completed)$")
    language: Optional[str] = None


class ShowUpdateRequest(BaseModel):
    show_datetime: Optional[datetime] = None
    standard_price: Optional[float] = Field(None, gt=0)
    premium_price: Optional[float] = Field(None, gt=0)
    platinum_price: Optional[float] = Field(None, gt=0)
    weekend_multiplier: Optional[float] = Field(None, ge=0.5, le=5.0)
    convenience_fee: Optional[float] = Field(None, ge=0)
    gst_rate: Optional[float] = Field(None, ge=0, le=1)
    cancellation_cutoff_hours: Optional[int] = Field(None, ge=0)
    buffer_minutes: Optional[int] = Field(None, ge=0, le=180)
    booking_open_at: Optional[datetime] = None
    booking_close_at: Optional[datetime] = None
    show_status: Optional[str] = Field(None, pattern=r"^(Scheduled|Active|Cancelled|Completed)$")
    is_active: Optional[bool] = None
    language: Optional[str] = None


class DiscountCodeCreateRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=50)
    description: Optional[str] = None
    discount_percent: Optional[float] = Field(None, gt=0, le=100)
    discount_amount: Optional[float] = Field(None, gt=0)
    max_discount: Optional[float] = Field(None, gt=0)
    min_booking_amount: float = Field(0.0, ge=0)
    valid_from: Optional[datetime] = None
    valid_until: Optional[datetime] = None
    usage_limit: Optional[int] = Field(None, ge=1)
    is_active: bool = True
    theater_id: Optional[str] = None


class DiscountCodeUpdateRequest(BaseModel):
    description: Optional[str] = None
    discount_percent: Optional[float] = Field(None, gt=0, le=100)
    discount_amount: Optional[float] = Field(None, gt=0)
    max_discount: Optional[float] = Field(None, gt=0)
    min_booking_amount: Optional[float] = Field(None, ge=0)
    valid_from: Optional[datetime] = None
    valid_until: Optional[datetime] = None
    usage_limit: Optional[int] = Field(None, ge=1)
    is_active: Optional[bool] = None


class DiscountCodeResponse(BaseModel):
    id: str
    theater_id: Optional[str] = None
    code: str
    description: Optional[str]
    discount_percent: Optional[float]
    discount_amount: Optional[float]
    max_discount: Optional[float]
    min_booking_amount: float
    valid_from: Optional[datetime]
    valid_until: Optional[datetime]
    usage_limit: Optional[int]
    times_used: int
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class ShowResponse(BaseModel):
    id: str
    movie_id: str
    movie_title: Optional[str] = None
    screen_id: str
    show_datetime: datetime
    standard_price: float
    premium_price: float
    platinum_price: float = 450.0
    weekend_multiplier: float = 1.0
    convenience_fee: float
    gst_rate: float
    cancellation_cutoff_hours: int
    buffer_minutes: int = 15
    booking_open_at: Optional[datetime] = None
    booking_close_at: Optional[datetime] = None
    show_status: str = "Active"
    language: Optional[str]
    is_active: bool = True
    screen: ScreenResponse
    available_seats: Optional[int] = None   # populated by query

    model_config = {"from_attributes": True}


class ScreenSeatResponse(BaseModel):
    id: str
    screen_id: str
    row_label: str
    col_number: int
    seat_label: str
    seat_type: str
    is_accessible: bool

    model_config = {"from_attributes": True}


class SeatUpdateRequest(BaseModel):
    seat_type: Optional[str] = Field(None, pattern=r'^(standard|premium|recliner)$')
    is_accessible: Optional[bool] = None


class RowSeatTypeUpdateRequest(BaseModel):
    row_label: str = Field(..., min_length=1, max_length=5)
    seat_type: str = Field(..., pattern=r'^(standard|premium|recliner)$')


class SeatResponse(BaseModel):
    id: str
    seat_label: str
    row_label: str
    col_number: int
    seat_type: str
    is_accessible: bool
    status: str         # available | booked | locked | blocked
    price: float

    model_config = {"from_attributes": True}


class SeatLockRequest(BaseModel):
    seat_ids: List[str] = Field(..., min_length=1, max_length=10)


class SeatUnlockRequest(BaseModel):
    seat_ids: Optional[List[str]] = None


class SeatLockResponse(BaseModel):
    show_id: str
    seat_ids: List[str]
    seat_labels: List[str] = []
    ttl_seconds: int
    expires_at: Optional[datetime] = None
    status: str


# ══════════════════════════════════════════════════════════════
# BOOKINGS
# ══════════════════════════════════════════════════════════════

class BookingItemRequest(BaseModel):
    seat_id: str

class BookingCreateRequest(BaseModel):
    show_id: str
    seat_ids: List[str] = Field(..., min_length=1, max_length=10)
    contact_email: EmailStr
    contact_mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    payment_method: str = Field("upi", pattern=r'^(upi|card|netbanking|simulated)$')
    upi_id: Optional[str] = None
    discount_code: Optional[str] = None

    @field_validator("show_id")
    @classmethod
    def validate_show_uuid(cls, v: str) -> str:
        import uuid as _uuid
        try:
            _uuid.UUID(v)
        except ValueError as exc:
            raise ValueError("show_id must be a valid UUID.") from exc
        return v

    @field_validator("seat_ids")
    @classmethod
    def validate_seat_uuids(cls, values: List[str]) -> List[str]:
        import uuid as _uuid
        for sid in values:
            try:
                _uuid.UUID(sid)
            except ValueError as exc:
                raise ValueError(f"seat_id '{sid}' must be a valid UUID (not a seat label).") from exc
        return values


class BookingItemResponse(BaseModel):
    id: str
    show_id: str
    seat_id: str
    seat_label: str
    seat_type: str
    price: float

    model_config = {"from_attributes": True}


class RefundSummaryResponse(BaseModel):
    id: str
    status: str
    amount: float
    decided_at: Optional[datetime] = None
    reason: Optional[str] = None
    flagged_for_review: bool = False


class PaymentSummaryResponse(BaseModel):
    id: str
    status: str
    amount: float
    currency: str = "INR"
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    signature_verified: bool = False
    is_simulated: bool = False
    failure_reason: Optional[str] = None
    created_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class AdminPaymentResponse(BaseModel):
    id: str
    booking_id: str
    booking_reference: Optional[str] = None
    booking_status: Optional[str] = None
    customer_id: Optional[str] = None
    customer_name: Optional[str] = None
    customer_email: Optional[str] = None
    movie_title: Optional[str] = None
    amount: float
    currency: str = "INR"
    status: str
    payment_method: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    signature_verified: bool = False
    is_simulated: bool = False
    failure_reason: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None


class BookingResponse(BaseModel):
    id: str
    reference: str
    user_id: Optional[str] = None
    theater_id: Optional[str] = None
    booking_source: str = "online"
    qr_token: Optional[str] = None
    checked_in_at: Optional[datetime] = None
    customer_name: Optional[str] = None
    customer_email: Optional[str] = None
    status: str
    ticket_amount: float
    convenience_fee: float
    gst_amount: float
    discount_amount: float = 0.0
    total_amount: float
    contact_email: str
    contact_mobile: Optional[str]
    payment_method: Optional[str]
    created_at: datetime
    items: List[BookingItemResponse]
    movie_title: Optional[str] = None
    show_datetime: Optional[datetime] = None
    theater_name: Optional[str] = None
    theater_slug: Optional[str] = None
    screen_number: Optional[int] = None
    cancellation_cutoff_hours: Optional[int] = None
    payment: Optional[PaymentSummaryResponse] = None
    refund_request: Optional[RefundSummaryResponse] = None
    cancellation_message: Optional[str] = None

    model_config = {"from_attributes": True}


class CounterBookingCreateRequest(BaseModel):
    show_id: str
    seat_ids: List[str] = Field(..., min_length=1, max_length=10)
    customer_name: str = Field(..., min_length=2, max_length=120)
    contact_email: Optional[EmailStr] = None
    contact_mobile: Optional[str] = Field(None, pattern=r'^\+?\d{7,15}$')
    payment_method: str = Field("cash", pattern=r"^(cash|card|upi)$")
    discount_code: Optional[str] = None


class QRValidateRequest(BaseModel):
    token: str = Field(..., min_length=3, max_length=200)
    check_in: bool = True


class QRValidateResponse(BaseModel):
    valid: bool
    already_used: bool = False
    message: str
    booking_id: Optional[str] = None
    reference: Optional[str] = None
    qr_token: Optional[str] = None
    booking_source: Optional[str] = None
    status: Optional[str] = None
    movie_title: Optional[str] = None
    theater_name: Optional[str] = None
    screen_number: Optional[int] = None
    show_datetime: Optional[datetime] = None
    seats: List[str] = []
    total_amount: Optional[float] = None
    customer_name: Optional[str] = None
    checked_in_at: Optional[datetime] = None


class PaymentSimulateRequest(BaseModel):
    booking_id: str
    simulate_outcome: str = Field("success", pattern=r'^(success|failure)$')
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    signature_verified: Optional[bool] = None


class MockPayRequest(BaseModel):
    outcome: str = Field("success", pattern=r'^(success|failure)$')


class PaymentOrderResponse(BaseModel):
    booking_id: str
    razorpay_order_id: str
    amount: float
    amount_paise: int
    currency: str = "INR"
    payment_mode: str = "mock"
    key_id: Optional[str] = None
    is_mock: bool


class PaymentVerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class ETicketResponse(BaseModel):
    booking_id: str
    reference: str
    qr_token: Optional[str] = None
    booking_source: str = "online"
    checked_in_at: Optional[datetime] = None
    status: str
    movie_title: Optional[str] = None
    theater_name: Optional[str] = None
    theater_address: Optional[str] = None
    theater_slug: Optional[str] = None
    screen_number: Optional[int] = None
    show_datetime: Optional[datetime] = None
    seats: List[str] = []
    total_amount: float
    qr_payload: str
    qr_svg: str


class RefundRequestResponse(BaseModel):
    id: str
    booking_id: str
    booking_reference: Optional[str] = None
    customer_name: Optional[str] = None
    customer_email: Optional[str] = None
    payment_status: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    amount: float
    status: str
    approved_by: Optional[str] = None
    reason: Optional[str] = None
    flagged_for_review: bool = False
    razorpay_refund_id: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class RefundDecisionRequest(BaseModel):
    action: str = Field(..., pattern=r'^(approve|reject)$')
    note: Optional[str] = None


# ══════════════════════════════════════════════════════════════
# SUPPORT TICKETS
# ══════════════════════════════════════════════════════════════

class TicketCreateRequest(BaseModel):
    subject: str = Field(..., min_length=5, max_length=300)
    description: str = Field(..., min_length=10, max_length=5000)
    booking_id: Optional[str] = None
    related_booking_ref: Optional[str] = None
    customer_name: Optional[str] = None
    customer_email: Optional[EmailStr] = None


class PreprocessRequest(BaseModel):
    subject: str = ""
    description: str = Field(..., min_length=1, max_length=5000)


class TicketActionRequest(BaseModel):
    staff_response: Optional[str] = None
    note: Optional[str] = None
    reason: Optional[str] = None


class TicketCategoryActionRequest(BaseModel):
    category: str
    reason: Optional[str] = None


class RulesUpdateRequest(BaseModel):
    confidence_threshold: Optional[float] = Field(None, ge=0.0, le=1.0)
    safety_patterns: Optional[List[str]] = None
    ignore_patterns: Optional[List[str]] = None
    priority_sla_hours: Optional[dict[str, dict[str, Any]]] = None
    note: Optional[str] = None


class TicketActivityResponse(BaseModel):
    id: str
    action: str
    actor_name: Optional[str]
    old_value: Optional[str]
    new_value: Optional[str]
    note: Optional[str]
    created_at: datetime

    model_config = {"from_attributes": True}


class TicketTransitionResponse(BaseModel):
    id: str
    from_status: Optional[str]
    to_status: str
    actor: str
    at: datetime
    reason: Optional[str]

    model_config = {"from_attributes": True}


class TicketResponse(BaseModel):
    id: str
    reference: str
    subject: str
    description: str
    masked_text: Optional[str] = None
    theater_id: Optional[str] = None
    booking_id: Optional[str] = None
    related_booking_ref: Optional[str]
    customer_name: Optional[str]
    customer_email: Optional[str]
    category: Optional[str] = None
    confidence: Optional[float] = None
    confirmed_category: Optional[str]
    summary: Optional[str] = None
    sentiment: Optional[str]
    entities: Optional[dict] = None
    model_version: Optional[str] = None
    priority: str
    sla_due_at: Optional[datetime] = None
    sla_breached: bool = False
    assigned_department: Optional[str]
    escalation_reason: Optional[str]
    safety_critical: bool = False
    needs_staff_confirmation: bool = False
    ai_enrichment_unavailable: bool = False
    assigned_staff_id: Optional[str]
    assigned_staff_name: Optional[str] = None
    is_ai_reviewed: bool
    status: str
    staff_response: Optional[str]
    resolved_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime
    transitions: List[TicketTransitionResponse] = []
    activities: List[TicketActivityResponse] = []
    debug_trace: Optional[dict] = None

    model_config = {"from_attributes": True}


class TicketListResponse(BaseModel):
    id: str
    reference: str
    subject: str
    category: Optional[str] = None
    confirmed_category: Optional[str]
    priority: str
    sla_due_at: Optional[datetime] = None
    sla_breached: bool = False
    assigned_department: Optional[str]
    status: str
    safety_critical: bool = False
    needs_staff_confirmation: bool = False
    sentiment: Optional[str]
    confidence: Optional[float] = None
    customer_name: Optional[str]
    created_at: datetime
    updated_at: datetime
    activities: List[TicketActivityResponse] = []

    model_config = {"from_attributes": True}


class TicketUpdateRequest(BaseModel):
    """Staff-only: update category, priority, department, status, or add response."""
    confirmed_category: Optional[str] = None
    priority: Optional[str] = None
    assigned_department: Optional[str] = None
    assigned_staff_id: Optional[str] = None
    status: Optional[str] = None
    staff_response: Optional[str] = None
    is_ai_reviewed: Optional[bool] = None
    note: Optional[str] = None   # internal note for activity log


# ══════════════════════════════════════════════════════════════
# ANALYTICS
# ══════════════════════════════════════════════════════════════

class AdminAnalyticsResponse(BaseModel):
    total_bookings: int
    tickets_sold: int = 0
    gross_booking_value: float = 0.0
    collected_payments: float = 0.0
    refunds_total: float = 0.0
    net_revenue: float
    average_occupancy: float
    revpas: float = 0.0
    today_shows: int = 0
    today_bookings: int = 0
    today_tickets_sold: int = 0
    today_collection: float = 0.0
    online_vs_counter: dict = {}
    screen_occupancy: List[dict] = []
    recent_bookings: List[dict] = []
    open_support_tickets: int
    high_priority_tickets: int
    escalated_tickets: int = 0
    total_tickets: int = 0
    ai_triage_accuracy: float | str
    ai_triage_insufficient_data: bool = True
    ai_triage_status: str = "insufficient_data"
    ai_triage_reviewed_count: int = 0
    staff_correction_rate: float = 0.0
    sla_compliance: dict = {}
    routing_share: dict = {}
    accuracy_trend: List[dict] = []
    ticket_volume_by_category: List[dict] = []
    booking_trend: List[dict]
    category_distribution: List[dict]
    movie_stats: List[dict]
    sentiment_distribution: dict
    date_range: dict = {}


class ActivityLogResponse(BaseModel):
    id: str
    actor_id: Optional[str] = None
    actor_name: Optional[str] = None
    actor_email: Optional[str] = None
    actor_role: Optional[str] = None
    action: str
    entity_type: str
    entity_id: Optional[str] = None
    summary: str
    details: Optional[dict] = None
    created_at: datetime

    model_config = {"from_attributes": True}
