FROM python:3.13-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ .

EXPOSE 8001

CMD ["sh", "-c", "alembic upgrade head && python scripts/seed.py && python scripts/import_cloudflare_snapshot.py && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8001}"]
