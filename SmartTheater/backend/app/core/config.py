"""
Application configuration loaded strictly from environment variables / .env.
No hardcoded localhost defaults in application settings.
"""

import os
import sys
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env", override=False)


def is_testing_env() -> bool:
    """Return True when running under pytest or with TESTING=true."""
    return os.getenv("TESTING", "false").lower() == "true" or "pytest" in sys.modules


def validate_database_url(url: str, testing: bool | None = None) -> str:
    """Enforce PostgreSQL outside of test runs; SQLite is permitted for tests only."""
    if testing is None:
        testing = is_testing_env()
    if not url:
        if testing:
            return "sqlite:///./test_smarttheater.db"
        raise ValueError(
            "DATABASE_URL is not configured. Set it in the environment or .env."
        )
    if url.startswith("sqlite") and not testing:
        raise ValueError(
            "SQLite is only allowed during tests. "
            "Configure PostgreSQL via DATABASE_URL."
        )
    return url


def _parse_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


class Settings:
    APP_NAME: str = os.getenv("APP_NAME", "SmartTheater API")
    VERSION: str = os.getenv("VERSION", "1.0.0")
    ENV: str = os.getenv("ENV", "development")
    DEBUG: bool = os.getenv("DEBUG", "false").lower() == "true"
    TESTING: bool = is_testing_env()

    # Security
    SECRET_KEY: str = os.getenv("SECRET_KEY", "smarttheater-dev-secret-key-change-in-production")
    ALGORITHM: str = os.getenv("ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))
    BCRYPT_ROUNDS: int = int(os.getenv("BCRYPT_ROUNDS", "12"))

    # Database (PostgreSQL via DATABASE_URL; SQLite allowed for tests only)
    DATABASE_URL: str = validate_database_url(
        os.getenv("DATABASE_URL", ""),
        testing=TESTING,
    )

    # Redis (temporary seat locks)
    REDIS_URL: str = os.getenv("REDIS_URL", "")
    SEAT_LOCK_TTL_SECONDS: int = int(os.getenv("SEAT_LOCK_TTL_SECONDS", "600"))

    # CORS
    CORS_ORIGINS: list[str] = _parse_csv(os.getenv("CORS_ORIGINS", ""))

    # ML & AI Enrichment
    ML_MODEL_DIR: Path = BASE_DIR / "app" / "ml" / "artifacts"
    ML_MODEL_PATH: Path = ML_MODEL_DIR / "ticket_classifier.joblib"
    ML_VECTORIZER_PATH: Path = ML_MODEL_DIR / "tfidf_vectorizer.joblib"
    ML_MODEL_VERSION: str = os.getenv("ML_MODEL_VERSION", "tfidf-logreg-v1.0")
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    EMBEDDING_MODEL_NAME: str = os.getenv("EMBEDDING_MODEL_NAME", "all-MiniLM-L6-v2")

    # Payments & Booking Fees
    RAZORPAY_KEY_ID: str = os.getenv("RAZORPAY_KEY_ID", "")
    RAZORPAY_KEY_SECRET: str = os.getenv("RAZORPAY_KEY_SECRET", "")
    RAZORPAY_WEBHOOK_SECRET: str = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")
    _HAS_RAZORPAY_KEYS: bool = bool(RAZORPAY_KEY_ID.strip() and RAZORPAY_KEY_SECRET.strip())
    MOCK_PAYMENTS: bool = os.getenv("MOCK_PAYMENTS", "false" if _HAS_RAZORPAY_KEYS else "true").lower() == "true"
    SIMULATED_PAYMENT: bool = MOCK_PAYMENTS
    DEFAULT_CONVENIENCE_FEE: float = float(os.getenv("DEFAULT_CONVENIENCE_FEE", "40.0"))
    DEFAULT_GST_RATE: float = float(os.getenv("DEFAULT_GST_RATE", "0.18"))

    # Support SLA, Privacy & Email
    AUTO_CLOSE_HOURS: int = int(os.getenv("AUTO_CLOSE_HOURS", "72"))
    RAW_TEXT_RETENTION_DAYS: int = int(os.getenv("RAW_TEXT_RETENTION_DAYS", "90"))
    TICKET_ENCRYPTION_KEY: str = os.getenv("TICKET_ENCRYPTION_KEY", "")
    ALLOW_PRODUCTION_SEED: bool = os.getenv("ALLOW_PRODUCTION_SEED", "false").lower() == "true"
    LOG_FORMAT: str = os.getenv("LOG_FORMAT", "json" if ENV.lower() == "production" else "text")

    # Rate Limiting
    RATE_LIMIT_ENABLED: bool = os.getenv("RATE_LIMIT_ENABLED", "true").lower() == "true"
    RATELIMIT_LOGIN_PER_MIN: int = int(os.getenv("RATELIMIT_LOGIN_PER_MIN", "15"))
    RATELIMIT_FORGOT_PASSWORD_PER_HOUR: int = int(os.getenv("RATELIMIT_FORGOT_PASSWORD_PER_HOUR", "5"))
    RATELIMIT_TICKET_PER_MIN: int = int(os.getenv("RATELIMIT_TICKET_PER_MIN", "10"))
    RATELIMIT_SEAT_LOCK_PER_MIN: int = int(os.getenv("RATELIMIT_SEAT_LOCK_PER_MIN", "30"))
    RATELIMIT_PAYMENT_PER_MIN: int = int(os.getenv("RATELIMIT_PAYMENT_PER_MIN", "20"))

    SMTP_HOST: str = os.getenv("SMTP_HOST", "")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
    SMTP_FROM: str = os.getenv("SMTP_FROM", "noreply@smarttheater.in")


_INSECURE_SECRET_KEYS = {
    "smarttheater-dev-secret-key-change-in-production",
    "smarttheater-local-dev-secret-key-not-for-prod",
    "changeme",
    "secret",
}


def validate_production_settings(cfg: Settings | None = None) -> None:
    """Fail fast on startup if running in production with insecure dev defaults."""
    cfg = cfg or settings
    if cfg.ENV.lower() not in ("production", "prod") or cfg.TESTING:
        return

    errors: list[str] = []
    if not cfg.SECRET_KEY or cfg.SECRET_KEY in _INSECURE_SECRET_KEYS or len(cfg.SECRET_KEY) < 32:
        errors.append("SECRET_KEY must be a non-default random string (>= 32 chars) in production.")
    if cfg.DEBUG:
        errors.append("DEBUG must be false in production.")
    if not cfg.TICKET_ENCRYPTION_KEY.strip():
        errors.append("TICKET_ENCRYPTION_KEY (Fernet key) must be set in production.")
    has_rzp = bool(cfg.RAZORPAY_KEY_ID.strip() and cfg.RAZORPAY_KEY_SECRET.strip())
    mock_explicit = os.getenv("MOCK_PAYMENTS", "").strip().lower() == "true"
    if not has_rzp and not mock_explicit:
        errors.append(
            "Configure RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET or set MOCK_PAYMENTS=true explicitly in production."
        )
    if errors:
        raise RuntimeError("Production configuration validation failed: " + " | ".join(errors))


settings = Settings()
