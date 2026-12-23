"""Configuration guardrails for the shared PostgreSQL runtime."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_pool_defaults_are_bounded_for_small_shared_database():
    settings = Settings(app_env="test")
    assert settings.db_pool_size == 5
    assert settings.db_max_overflow == 5
    assert settings.db_pool_recycle_seconds == 1800
    assert settings.db_pool_timeout_seconds == 30


def test_pooler_url_is_normalized_for_psycopg():
    settings = Settings(
        app_env="staging",
        database_url="postgres://chargewise.pooler:secret@pooler.example:5432/postgres",
    )
    assert settings.database_url.startswith("postgresql+psycopg://")


@pytest.mark.parametrize("url", [
    "postgresql+psycopg://user:pass@localhost:5432/chargewise",
    "postgresql+psycopg://user:pass@127.0.0.1:5432/chargewise",
])
def test_deployed_environment_rejects_local_database(url):
    with pytest.raises(ValidationError, match="DATABASE_URL must point"):
        Settings(app_env="staging", database_url=url)


def test_deployed_environment_accepts_remote_database():
    settings = Settings(
        app_env="staging",
        database_url="postgresql+psycopg://app:secret@db.example.com:5432/postgres",
    )
    assert settings.app_env == "staging"
