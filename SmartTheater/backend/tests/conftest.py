"""
Pytest configuration:
Uses real PostgreSQL (with pgvector) and real Redis by default so locking,
row-level FOR UPDATE concurrency, pgvector, and booking/analytics queries match production.
Set USE_SQLITE_TESTS=true only for offline unit runs without PostgreSQL/Redis.
"""

import fnmatch
import os
import sys
import threading
import time
from pathlib import Path

USE_SQLITE = os.getenv("USE_SQLITE_TESTS", "false").lower() == "true"

os.environ["TESTING"] = "true"
os.environ["MOCK_PAYMENTS"] = "true"
if USE_SQLITE:
    os.environ["DATABASE_URL"] = "sqlite:///./test_smarttheater.db"
else:
    os.environ["DATABASE_URL"] = os.getenv(
        "TEST_DATABASE_URL",
        "postgresql://postgres:postgres@localhost:5432/smarttheater_test",
    )
    os.environ["REDIS_URL"] = os.getenv("TEST_REDIS_URL", "redis://localhost:6379/15")

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import pytest
import redis as redis_lib
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker

from app.db.base import Base
from app.db.session import get_db
from app.db.seed import seed
from app.main import app
from app.services import seat_lock_service
from app.utils.rate_limit import reset_rate_limits


class InMemoryRedis:
    """Thread-safe in-memory Redis stub (used only when USE_SQLITE_TESTS=true)."""

    def __init__(self):
        self._store: dict[str, tuple[str, float | None]] = {}
        self._lock = threading.Lock()

    def _purge_expired_locked(self):
        now = time.monotonic()
        expired = [k for k, (_, exp) in self._store.items() if exp is not None and now >= exp]
        for k in expired:
            del self._store[k]

    def ping(self) -> bool:
        return True

    def get(self, key: str):
        with self._lock:
            self._purge_expired_locked()
            entry = self._store.get(key)
            return entry[0] if entry else None

    def set(self, key: str, value: str, nx: bool = False, ex: int | None = None) -> bool:
        with self._lock:
            self._purge_expired_locked()
            if nx and key in self._store:
                return False
            exp = (time.monotonic() + ex) if ex is not None else None
            self._store[key] = (value, exp)
            return True

    def ttl(self, key: str) -> int:
        with self._lock:
            self._purge_expired_locked()
            entry = self._store.get(key)
            if not entry:
                return -2
            if entry[1] is None:
                return -1
            return max(0, int(round(entry[1] - time.monotonic())))

    def eval(self, script: str, numkeys: int, *keys_and_args):
        with self._lock:
            self._purge_expired_locked()
            keys = list(keys_and_args[:numkeys])
            args = list(keys_and_args[numkeys:])
            owner_id = args[0]

            deleted = 0
            for k in keys:
                entry = self._store.get(k)
                if entry is not None and entry[0] == owner_id:
                    del self._store[k]
                    deleted += 1
            return deleted

    def delete(self, *keys) -> int:
        with self._lock:
            self._purge_expired_locked()
            count = 0
            for k in keys:
                if k in self._store:
                    del self._store[k]
                    count += 1
            return count

    def scan_iter(self, match: str = "*"):
        with self._lock:
            self._purge_expired_locked()
            matched = [k for k in self._store.keys() if fnmatch.fnmatch(k, match)]
        for k in matched:
            yield k

    def mget(self, keys):
        with self._lock:
            self._purge_expired_locked()
            return [self._store[k][0] if k in self._store else None for k in keys]

    def flushdb(self):
        with self._lock:
            self._store.clear()


_pg_engine = None
_PgSessionFactory = None


def _get_pg_factory():
    global _pg_engine, _PgSessionFactory
    if _pg_engine is None:
        _pg_engine = create_engine(os.environ["DATABASE_URL"], pool_pre_ping=True)
        with _pg_engine.begin() as conn:
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        Base.metadata.drop_all(bind=_pg_engine)
        Base.metadata.create_all(bind=_pg_engine)
        _PgSessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=_pg_engine)
    return _pg_engine, _PgSessionFactory


def _truncate_pg(engine) -> None:
    table_names = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    if table_names:
        with engine.begin() as conn:
            conn.execute(text(f"TRUNCATE TABLE {table_names} RESTART IDENTITY CASCADE"))


@pytest.fixture(scope="function")
def db_session(tmp_path):
    if USE_SQLITE:
        db_file = tmp_path / "test.db"
        url = f"sqlite:///{db_file}"
        eng = create_engine(url, connect_args={"check_same_thread": False})

        @event.listens_for(eng, "connect")
        def _fk(dbapi_conn, _):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.close()

        Base.metadata.create_all(bind=eng)
        TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()
            eng.dispose()
    else:
        eng, Factory = _get_pg_factory()
        _truncate_pg(eng)
        session = Factory()
        session._pg_factory = Factory
        try:
            yield session
        finally:
            session.close()


@pytest.fixture(scope="function")
def seeded_db(db_session):
    seed(db_session=db_session)
    return db_session


@pytest.fixture(scope="function")
def fake_redis():
    if USE_SQLITE:
        return InMemoryRedis()
    r = redis_lib.Redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
    r.ping()
    r.flushdb()
    return r


@pytest.fixture(scope="function")
def client(seeded_db, fake_redis):
    reset_rate_limits()
    seat_lock_service.set_redis_client(fake_redis)

    def _override_get_db():
        factory = getattr(seeded_db, "_pg_factory", None)
        if factory is not None:
            req_db = factory()
            try:
                yield req_db
            finally:
                req_db.close()
        else:
            try:
                yield seeded_db
            finally:
                pass

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
    seat_lock_service.set_redis_client(None)
    if not USE_SQLITE:
        fake_redis.flushdb()
    reset_rate_limits()
