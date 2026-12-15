#!/usr/bin/env bash
set -euo pipefail

python - <<'PY'
import os, time
import psycopg

raw_url = os.environ.get("DATABASE_URL", "postgresql+psycopg://postgres:postgres@db:5432/annotated_reading")
url = raw_url.replace("postgresql+psycopg://", "postgresql://", 1)
if url.startswith("postgresql://"):
    for attempt in range(30):
        try:
            with psycopg.connect(url, connect_timeout=2) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
            break
        except Exception as exc:
            print(f"Waiting for PostgreSQL ({attempt + 1}/30): {exc}")
            time.sleep(1.5)
    else:
        raise RuntimeError("PostgreSQL did not become ready in time")
PY

alembic upgrade head
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
