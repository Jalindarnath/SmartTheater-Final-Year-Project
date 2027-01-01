"""
Import all models here so SQLAlchemy knows about them when creating tables
or running Alembic autogenerate migrations.
"""

from app.db.session import Base  # noqa: F401

from app.models.user import User, UserRole, PasswordResetToken, RevokedToken  # noqa: F401
from app.models.movie import Movie, MovieEmbedding, MOVIE_EMBEDDING_DIM  # noqa: F401
from app.models.theater import (  # noqa: F401
    Theater, Screen, Seat, SeatType, Show,
    ShowSeat, ShowSeatStatus,
)
from app.models.booking import (  # noqa: F401
    Booking, BookingItem, BookingStatus,
    Payment, PaymentStatus,
    RefundRequest, RefundStatus,
    DiscountCode,
)
from app.models.support_ticket import (  # noqa: F401
    SupportTicket, TicketTransition, TicketActivity,
    PredictionLog, RuleDecisionLog, FeedbackLog,
    StaffNotification, RulesConfigVersion,
    TicketCategory, TicketPriority, TicketStatus, TicketSentiment,
)
from app.models.activity_log import ActivityLog  # noqa: F401
from app.models.theater_ops import (  # noqa: F401
    TheaterPolicy,
    TheaterBlackout,
    UserNotification,
    TheaterAnnouncement,
    MovieReview,
    TheaterPayoutAccount,
)
