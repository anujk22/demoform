.PHONY: install test backend-check frontend-check contracts-check dev-fixture verify-final-sample provider-preflight storage-preflight prove-real-tts seed sidecar up down logs

PYTHON ?= python3.11
BACKEND_VENV := $(CURDIR)/backend/.venv
BACKEND_PYTHON := $(BACKEND_VENV)/bin/python

install:
	@test -x "$(BACKEND_PYTHON)" || $(PYTHON) -m venv "$(BACKEND_VENV)"
	$(BACKEND_PYTHON) -m pip install -e './backend[dev]'
	cd frontend && npm ci

test: contracts-check backend-check frontend-check

contracts-check:
	$(BACKEND_PYTHON) shared/validate_schemas.py
	$(BACKEND_PYTHON) shared/contract_integration_check.py

backend-check:
	cd backend && $(BACKEND_PYTHON) -m ruff check app tests
	cd backend && $(BACKEND_PYTHON) -m mypy app
	cd backend && $(BACKEND_PYTHON) -m pytest

frontend-check:
	cd frontend && npm run typecheck
	cd frontend && npm run build

dev-fixture:
	./sample/generate_dev_fixture.sh

verify-final-sample:
	./deployment/verify_final_sample.sh

provider-preflight:
	cd backend && $(BACKEND_PYTHON) -m app.preflight providers --json

storage-preflight:
	cd backend && $(BACKEND_PYTHON) -m app.preflight storage --json

prove-real-tts:
	cd backend && $(BACKEND_PYTHON) -m app.proof

seed: verify-final-sample provider-preflight storage-preflight
	$(BACKEND_PYTHON) -m app.seed

sidecar:
	./packaging/build_sidecar.sh

up:
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=200
