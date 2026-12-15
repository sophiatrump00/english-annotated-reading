from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Configure isolated SQLite + temp data dir before importing app modules
TEST_DIR = Path("/tmp/ear_pytest_data")
TEST_DIR.mkdir(parents=True, exist_ok=True)
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DIR / 'test.db'}"
os.environ["DATA_DIR"] = str(TEST_DIR)
os.environ["LLM_PROVIDER"] = "mock"
os.environ["TTS_DEFAULT_ENGINE"] = "mock"

from app.config import settings  # noqa: E402
from app.database import Base, get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import seed_default_legend_categories  # noqa: E402


@pytest.fixture()
def db_session(tmp_path):
    settings.data_dir = tmp_path
    settings.epubs_dir.mkdir(parents=True, exist_ok=True)
    settings.tts_dir.mkdir(parents=True, exist_ok=True)

    engine = create_engine(
        f"sqlite:///{tmp_path / 'unit.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    with TestingSession() as session:
        seed_default_legend_categories(session)
        yield session


@pytest.fixture()
def client(db_session):
    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
