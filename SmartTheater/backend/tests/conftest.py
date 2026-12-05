"""Pytest configuration using an isolated SQLite test database and in-memory Redis stub."""

import fnmatch
import os
import sys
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


class InMemoryRedis:
    """Minimal in-memory Redis stub supporting eval, scan_iter, mget, delete, and ping."""

    def __init__(self):
        self._store: dict[str, tuple[str, float | None]] = {}

    def _purge_expired(self):
        now = time.monotonic()
        expired = [k for k, (_, exp) in self._store.items() if exp is not None and now >= exp]
        for k in expired:
            del self._store[k]

    def ping(self) -> bool:
        return True

    def eval(self, script: str, numkeys: int, *keys_and_args):
        self._purge_expired()
        keys = list(keys_and_args[:numkeys])
        args = list(keys_and_args[numkeys:])
        user_id = args[0]

        if "SET" in script:
            ttl = int(args[1])
            for k in keys:
                entry = self._store.get(k)
                if entry is not None and entry[0] != user_id:
                    return 0
            exp = time.monotonic() + ttl
            for k in keys:
                self._store[k] = (user_id, exp)
            return 1

        released = 0
        for k in keys:
            entry = self._store.get(k)
            if entry is not None and entry[0] == user_id:
                del self._store[k]
                released += 1
        return released

    def delete(self, *keys) -> int:
        self._purge_expired()
        count = 0
        for k in keys:
            if k in self._store:
                del self._store[k]
                count += 1
        return count

    def scan_iter(self, match: str = "*"):
        self._purge_expired()
        for k in list(self._store.keys()):
            if fnmatch.fnmatch(k, match):
                yield k

    def mget(self, keys):
        self._purge_expired()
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
def client(seeded_db):
    seat_lock_service.set_redis_client(InMemoryRedis())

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
