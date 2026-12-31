"""
SmartTheater FastAPI application entry point.
Includes lifespan-managed startup, ML model loading, and 30-second Redis seat-lock expiry sweep.
"""

import asyncio
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.routes import (
    admin_operations,
    admin_staff,
    analytics,
    auth,
    bookings,
    movies,
    payments,
    refunds,
    shows,
    super_admin,
    theater_ops,
    theaters,
)
from app.core.config import settings, validate_production_settings
from app.db.base import Base  # noqa – imports all models so metadata is populated
from app.db.session import SessionLocal, engine
from app.services import lifecycle_service, seat_lock_service
from app.tickets import classifier as ticket_classifier
from app.tickets import routes as ticket_routes
from app.tickets import service as ticket_service
from app.utils.errors import RequestIDMiddleware, register_exception_handlers
from app.utils.logging_config import configure_logging

configure_logging(settings.LOG_FORMAT)
logger = logging.getLogger(__name__)

SWEEP_INTERVAL_SECONDS = 30

OPENAPI_TAGS = [
    {"name": "Health", "description": "Service health and readiness probes."},
    {"name": "Authentication", "description": "Registration, login, logout, password reset, and user profile endpoints."},
    {"name": "Admin Staff", "description": "Administrator user and role management."},
    {"name": "Admin Operations", "description": "Administrator CRUD for movies, screens, shows, seat blocking, and discount codes."},
    {"name": "Movies & Shows", "description": "Browse movies, showtimes, and semantic search."},
    {"name": "Shows & Seats", "description": "Show seat map and Redis-backed temporary locks."},
    {"name": "Bookings", "description": "Booking creation, payment orders, e-tickets, and cancellations."},
    {"name": "Payments", "description": "Razorpay signature verification and webhook handling."},
    {"name": "Refunds", "description": "Staff/Administrator refund request approval workflow."},
    {"name": "Support Tickets", "description": "Customer support submission, ML triage, WebSocket feed, and staff queue."},
    {"name": "Admin & ML Ops", "description": "Model metrics, feedback export, retraining, and dynamic rules configuration."},
    {"name": "Admin Analytics", "description": "Platform operational and AI triage analytics."},
]


async def _seat_lock_reconciliation_loop(stop_event: asyncio.Event) -> None:
    """Periodically sweep expired Redis locks and reset PostgreSQL ShowSeat rows to Available."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=SWEEP_INTERVAL_SECONDS)
            break
        except asyncio.TimeoutError:
            pass
        db = SessionLocal()
        try:
            reset_count = seat_lock_service.reconcile_expired_show_seats(db)
            if reset_count:
                logger.info("Reconciled %d expired ShowSeat locks back to Available.", reset_count)
            sweep_res = ticket_service.sweep_tickets_sla_and_autoclose(db)
            if sweep_res["sla_breached"] or sweep_res["auto_closed"]:
                logger.info("Ticket sweep: %s", sweep_res)
            lc_res = lifecycle_service.sweep_show_lifecycle(db)
            if lc_res["activated"] or lc_res["completed"]:
                logger.info("Show lifecycle sweep: %s", lc_res)
        except Exception as exc:
            logger.warning("Background reconciliation sweep failed: %s", exc)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_production_settings(settings)
    if settings.TESTING:
        logger.info("Test mode: ensuring SQLite test tables exist...")
        Base.metadata.create_all(bind=engine)
    logger.info("Database configured (Alembic-managed PostgreSQL in production).")

    loaded = ticket_classifier.load_model()
    if loaded:
        logger.info("SVM ticket classifier loaded successfully (%s).", ticket_classifier.get_model_version())
    else:
        logger.warning("SVM ticket classifier not found. Run 'python -m app.cli train' to train the model.")

    stop_event = asyncio.Event()
    sweep_task = None
    if not settings.TESTING:
        sweep_task = asyncio.create_task(_seat_lock_reconciliation_loop(stop_event))

    try:
        yield
    finally:
        stop_event.set()
        if sweep_task is not None:
            sweep_task.cancel()
            try:
                await sweep_task
            except asyncio.CancelledError:
                pass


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
    lifespan=lifespan,
)

app.add_middleware(RequestIDMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "X-Page", "X-Page-Size", "Retry-After", "X-Request-ID"],
)
register_exception_handlers(app)

app.include_router(auth.router, prefix="/api")
app.include_router(admin_staff.router, prefix="/api")
app.include_router(admin_staff.customers_router, prefix="/api")
app.include_router(admin_operations.router, prefix="/api")
app.include_router(movies.router, prefix="/api")
app.include_router(theaters.router, prefix="/api")
app.include_router(theaters.admin_router, prefix="/api")
app.include_router(theater_ops.public_router, prefix="/api")
app.include_router(theater_ops.admin_router, prefix="/api")
app.include_router(super_admin.router, prefix="/api")
app.include_router(shows.router, prefix="/api")
app.include_router(bookings.router, prefix="/api")
app.include_router(bookings.staff_admin_router, prefix="/api")
app.include_router(payments.router, prefix="/api")
app.include_router(refunds.router, prefix="/api")
app.include_router(ticket_routes.router, prefix="/api")
app.include_router(ticket_routes.ws_router, prefix="/api")
app.include_router(ticket_routes.admin_ml_router, prefix="/api")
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
    ml_ok = ticket_classifier.is_model_loaded()
    ml_ver = ticket_classifier.get_model_version()
    gemini_ok = bool(settings.GEMINI_API_KEY.strip())

    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": settings.VERSION,
        "database": db_info,
        "redis": {"status": "connected" if redis_ok else "unavailable"},
        "redis_connected": redis_ok,
        "ml_model": {"loaded": ml_ok, "version": ml_ver},
        "ml_model_loaded": ml_ok,
        "gemini_configured": gemini_ok,
        "simulated_payment": settings.MOCK_PAYMENTS,
    }


@app.get("/api/ready", tags=["Health"])
def readiness_check():
    """Readiness probe: returns 200 only when DB, Redis, and SVM model are all ready; 503 otherwise."""
    db_info = _check_database()
    db_ok = db_info["status"] == "connected"
    redis_ok = seat_lock_service.is_redis_healthy()
    ml_ok = ticket_classifier.is_model_loaded()

    payload = {
        "status": "ready" if (db_ok and redis_ok and ml_ok) else "not_ready",
        "database": db_info,
        "redis_connected": redis_ok,
        "ml_model_loaded": ml_ok,
    }
    if not (db_ok and redis_ok and ml_ok):
        return JSONResponse(
            status_code=503,
            content={
                **payload,
                "error": {
                    "code": "SERVICE_UNAVAILABLE",
                    "message": "Service dependencies are not ready.",
                    "details": payload,
                },
            },
        )
    return payload
