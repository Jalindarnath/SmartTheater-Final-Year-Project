"""Pytest configuration using an isolated SQLite test database and thread-safe in-memory Redis stub."""

import fnmatch
import os
import sys
import threading
import time
from pathlib import Path

os.environ["TESTING"] = "true"
os.environ["DATABASE_URL"] = "sqlite:///./test_smarttheater.db"

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.db.base import Base
from app.db.session import get_db
from app.db.seed import seed
from app.main import app
from app.services import seat_lock_service
from app.utils.rate_limit import reset_rate_limits


class InMemoryRedis:
    """Thread-safe in-memory Redis stub supporting SET NX EX, GET, Lua compare-and-delete, SCAN, MGET, DEL, PING."""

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


@pytest.fixture(scope="function")
def db_session(tmp_path):
    db_file = tmp_path / "test.db"
    url = f"sqlite:///{db_file}"
    engine = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _fk(dbapi_conn, _):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture(scope="function")
def seeded_db(db_session):
    seed(db_session=db_session)
    return db_session


@pytest.fixture(scope="function")
def fake_redis():
    return InMemoryRedis()


@pytest.fixture(scope="function")
def client(seeded_db, fake_redis):
    reset_rate_limits()
    seat_lock_service.set_redis_client(fake_redis)

    def _override_get_db():
        try:
            yield seeded_db
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
    seat_lock_service.set_redis_client(None)
    reset_rate_limits()
