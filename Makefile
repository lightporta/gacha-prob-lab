.PHONY: install test dev-backend dev-frontend build export

install:
	python3.11 -m venv .venv
	.venv/bin/pip install -r backend/requirements.txt
	cd frontend && npm install

test:
	.venv/bin/python -m pytest -q

dev-backend:
	.venv/bin/uvicorn backend.api:app --reload --port 8000

dev-frontend:
	cd frontend && npm run dev -- --port 5173

build:
	cd frontend && npm run build

export:
	.venv/bin/python -m backend.cli export --out ./exports
