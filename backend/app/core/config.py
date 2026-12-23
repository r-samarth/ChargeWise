from functools import lru_cache
import re
from typing import List
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


PRODUCTION_CORS_ORIGINS = (
    "https://chargewise.samarth-r.dev,"
    "https://frontend-691q.vercel.app,"
    "https://frontend-691q-samarth-r18s-projects.vercel.app,"
    "https://frontend-691q-git-main-samarth-r18s-projects.vercel.app"
)


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "ChargeWise API"
    app_env: str = "development"
    port: int = 8001
    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        + PRODUCTION_CORS_ORIGINS
    )

    database_url: str = (
        "postgresql+psycopg://chargewise:chargewise_dev_pass@localhost:5432/chargewise"
    )
    # Keep application-side pools small: Supabase has a finite per-project
    # connection budget shared by Render, Hyperdrive, migrations and tooling.
    db_pool_size: int = Field(default=5, ge=1, le=20)
    db_max_overflow: int = Field(default=5, ge=0, le=20)
    db_pool_recycle_seconds: int = Field(default=1800, ge=60, le=86400)
    db_pool_timeout_seconds: int = Field(default=30, ge=1, le=120)
    db_connect_timeout_seconds: int = Field(default=10, ge=1, le=60)

    firebase_project_id: str = "demo-chargewise"
    firebase_service_account_json: str | None = None
    firebase_check_revoked: bool = False
    firebase_auth_emulator_host: str | None = None
    firestore_emulator_host: str | None = None

    osrm_base_url: str = "https://router.project-osrm.org"
    open_meteo_elevation_url: str = "https://api.open-meteo.com/v1/elevation"
    ocm_api_key: str | None = None

    rate_limit_per_minute: int = 120

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, v: str) -> str:
        if isinstance(v, str):
            s = v.strip().strip('"').strip("'").strip()
            if s.startswith("DATABASE_URL="):
                s = s[len("DATABASE_URL="):].strip().strip('"').strip("'")
            match = re.search(r"(postgres(?:ql)?(?:\+psycopg)?://[^\s'\"]+)", s)
            if match:
                s = match.group(1)
            if s.startswith("postgres://"):
                return "postgresql+psycopg://" + s[len("postgres://"):]
            if s.startswith("postgresql://"):
                return "postgresql+psycopg://" + s[len("postgresql://"):]
            return s
        return v

    @model_validator(mode="after")
    def require_remote_database_in_deployed_environments(self):
        """Fail closed instead of silently starting against localhost in staging/prod."""
        if self.app_env.lower() in {"staging", "production"}:
            host = urlparse(self.database_url).hostname
            if not host or host in {"localhost", "127.0.0.1", "::1"}:
                raise ValueError(
                    "DATABASE_URL must point to the provisioned shared PostgreSQL "
                    "database in staging/production."
                )
        return self

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
