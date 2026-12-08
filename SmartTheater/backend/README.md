# SmartTheater Backend

FastAPI + SQLAlchemy + Alembic + PostgreSQL (`pgvector`) + Redis backend for SmartTheater.

See the root [README.md](../../README.md) for `make setup`, `make up`, `make seed`, `make run`, and `make test`.

## Manual Commands (from `SmartTheater/backend`)
```zsh
cp .env.example .env
.venv/bin/python -m alembic upgrade head
.venv/bin/python -m app.db.seed
.venv/bin/uvicorn app.main:app --reload --port 8000
TESTING=true .venv/bin/pytest -v
```

