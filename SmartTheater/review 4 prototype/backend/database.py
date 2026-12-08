"""
Database engine configuration supporting PostgreSQL and SQLite.
Uses PostgreSQL if DATABASE_URL is configured, with graceful local fallback.
"""

import os
from pathlib import Path
from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

BASE_DIR = Path(__file__).resolve().parent

# Default PostgreSQL URL (can be customized via environment variable)
POSTGRES_DEFAULT = "postgresql://postgres:postgres@localhost:5432/smarttheater"
SQLITE_FALLBACK = f"sqlite:///{BASE_DIR}/smarttheater_fastapi.db"

raw_url = os.getenv("DATABASE_URL", "").strip()

def create_configured_engine():
    # If explicit DATABASE_URL provided (e.g. PostgreSQL)
    if raw_url:
        db_url = raw_url
        if db_url.startswith("postgres://"):
            db_url = db_url.replace("postgres://", "postgresql://", 1)
        try:
            eng = create_engine(
                db_url,
                connect_args={"check_same_thread": False} if "sqlite" in db_url else {},
                pool_pre_ping=True
            )
            # Test connection
            with eng.connect() as conn:
                pass
            print(f"[DB] Connected to Database: {db_url.split('@')[-1] if '@' in db_url else db_url}")
            return eng, db_url
        except Exception as e:
            print(f"[DB] Could not connect to configured DB ({e}). Falling back to SQLite.")

    # Fallback to local SQLite file
    eng = create_engine(
        SQLITE_FALLBACK,
        connect_args={"check_same_thread": False}
    )
    @event.listens_for(eng, "connect")
    def set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    print(f"[DB] Using Database: {SQLITE_FALLBACK}")
    return eng, SQLITE_FALLBACK

engine, ACTIVE_DATABASE_URL = create_configured_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
