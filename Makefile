BACKEND_DIR := SmartTheater/backend
VENV := $(BACKEND_DIR)/.venv
PYTHON := $(if $(wildcard $(VENV)/bin/python),$(VENV)/bin/python,python3)
PIP := $(if $(wildcard $(VENV)/bin/pip),$(VENV)/bin/pip,pip3)

.PHONY: setup up seed run test migrate

setup:
	@if [ ! -d "$(VENV)" ]; then python3 -m venv $(VENV); fi
	$(VENV)/bin/pip install --upgrade pip
	$(VENV)/bin/pip install -r $(BACKEND_DIR)/requirements.txt
	@if [ ! -f "$(BACKEND_DIR)/.env" ]; then cp $(BACKEND_DIR)/.env.example $(BACKEND_DIR)/.env; fi
	@if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then \
		echo "Docker daemon unavailable; running macOS Homebrew setup..."; \
		bash scripts/setup_mac.sh; \
	fi

up:
	@if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then \
		docker compose up -d db redis; \
	else \
		bash scripts/setup_mac.sh; \
	fi
	cd $(BACKEND_DIR) && $(abspath $(PYTHON)) -m alembic upgrade head

migrate:
	cd $(BACKEND_DIR) && $(abspath $(PYTHON)) -m alembic upgrade head

seed:
	cd $(BACKEND_DIR) && $(abspath $(PYTHON)) -m app.db.seed

run:
	cd $(BACKEND_DIR) && $(abspath $(PYTHON)) -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload --reload-include '*.env'

test:
	cd $(BACKEND_DIR) && TESTING=true $(abspath $(PYTHON)) -m pytest -v

