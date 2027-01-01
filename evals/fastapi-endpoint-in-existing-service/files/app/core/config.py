from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from the environment or `.env`. A missing value stops startup."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: Literal["local", "dev", "uat", "prod"]

    @property
    def is_local(self) -> bool:
        return self.environment == "local"
