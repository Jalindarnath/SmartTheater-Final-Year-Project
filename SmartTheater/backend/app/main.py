"""
SmartTheater FastAPI application entry point.
"""

import logging
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.core.config import settings
from app.db.session import engine
from app.db.base import Base  # noqa – imports all models so metadata is populated
from app.api.routes import auth, movies, shows, bookings, support_tickets, analytics, admin_staff, admin_operations
from app.ml import predict as ml_predict
from app.services import seat_lock_service
from app.utils.errors import RequestIDMiddleware, register_exception_handlers

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

OPENAPI_TAGS = [
    {"name": "Health", "description": "Service health and readiness probes."},
    {"name": "Authentication", "description": "Registration, login, logout, password reset, and user profile endpoints."},
    {"name": "Admin Staff", "description": "Administrator user and role management."},
    {"name": "Admin Operations", "description": "Administrator CRUD for movies, screens, shows, seat blocking, and discount codes."},
    {"name": "Movies & Shows", "description": "Browse movies, showtimes, and semantic search."},
    {"name": "Shows & Seats", "description": "Show seat map and Redis-backed temporary locks."},
    {"name": "Bookings", "description": "Booking creation, payment verification, e-tickets, and cancellations."},
    {"name": "Support Tickets", "description": "Customer support submission, ML triage, and staff queue."},
    {"name": "Admin Analytics", "description": "Platform operational and AI triage analytics."},
]

app = FastAPI(
    title=settings.APP_NAME,
    version=settings.VERSION,
    description=(
        "SmartTheater: Intelligent Movie Booking and Automated Support Ticket "
        "Triage and Routing System."
    ),
    openapi_tags=OPENAPI_TAGS,
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    openapi_url="/api/openapi.json",
)

app.add_middleware(RequestIDMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
register_exception_handlers(app)


@app.on_event("startup")
def startup():
    if settings.TESTING:
        logger.info("Test mode: ensuring SQLite test tables exist...")
        Base.metadata.create_all(bind=engine)
    logger.info("Database configured (Alembic-managed PostgreSQL in production).")

    loaded = ml_predict.load_model()
    if loaded:
        logger.info("ML model loaded successfully.")
    else:
        logger.warning("ML model not found. Run 'python -m app.ml.train' to train the model.")


app.include_router(auth.router, prefix="/api")
app.include_router(admin_staff.router, prefix="/api")
app.include_router(admin_operations.router, prefix="/api")
app.include_router(movies.router, prefix="/api")
app.include_router(shows.router, prefix="/api")
app.include_router(bookings.router, prefix="/api")
app.include_router(support_tickets.router, prefix="/api")
app.include_router(analytics.router, prefix="/api")


def _check_database() -> dict:
    dialect = "sqlite" if settings.DATABASE_URL.startswith("sqlite") else "postgresql"
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"status": "connected", "dialect": dialect}
    except Exception as exc:
        logger.warning("Database health check failed: %s", exc)
        return {"status": "unavailable", "dialect": dialect}


@app.get("/api/health", tags=["Health"])
def health_check():
    """Health check endpoint reporting database, Redis, ML model, and Gemini status."""
    db_info = _check_database()
    redis_ok = seat_lock_service.is_redis_healthy()
    ml_ok = ml_predict.is_model_loaded()
    gemini_ok = bool(settings.GEMINI_API_KEY.strip())

    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": settings.VERSION,
        "database": db_info,
        "redis": {"status": "connected" if redis_ok else "unavailable"},
        "redis_connected": redis_ok,
        "ml_model": {"loaded": ml_ok, "version": settings.ML_MODEL_VERSION},
        "ml_model_loaded": ml_ok,
        "gemini_configured": gemini_ok,
        "simulated_payment": settings.MOCK_PAYMENTS,
    }
