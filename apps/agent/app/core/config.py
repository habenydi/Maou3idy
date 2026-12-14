from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    gemini_api_key: str
    database_url: str
    # Inside docker: http://api-gateway:8080
    # From the host:  https://localhost:4430/api  (with VERIFY_SSL=false, self-signed cert)
    api_gateway: str = "http://api-gateway:8080"
    time_out: int = 10
    verify_ssl: bool = True
    # Browser origins allowed to call this service (CORS), comma-separated.
    # The platform's public URL, same value as the gateway's NGINX_URL.
    cors_origins: str = "https://localhost:4430"

    model_config = {
        "env_file": ".env"
    }

    @field_validator("cors_origins")
    @classmethod
    def no_wildcard(cls, value: str) -> str:
        origins = [o.strip() for o in value.split(",") if o.strip()]
        if "*" in origins:
            # Credentials are allowed, so a wildcard would let any site send
            # requests carrying the user's session.
            raise ValueError("CORS_ORIGINS must list exact origins, '*' is not allowed")
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
