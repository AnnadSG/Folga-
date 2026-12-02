"""Configuração lida das variáveis de ambiente (Railway → Variables)."""
import os
import secrets
from dataclasses import dataclass, field


def _db_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./folga.db")
    # Railway/Heroku dão "postgres://" ou "postgresql://"; o SQLAlchemy 2 + psycopg3 quer "postgresql+psycopg://"
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=_db_url)
    # Password do painel /admin. Obrigatória em produção.
    admin_password: str = field(default_factory=lambda: os.getenv("ADMIN_PASSWORD", ""))
    # Chave para assinar a sessão do admin. Se faltar, é gerada no arranque (as sessões caem a cada deploy).
    secret_key: str = field(default_factory=lambda: os.getenv("SECRET_KEY") or secrets.token_urlsafe(32))
    # Opcional: liga a leitura de recibos por foto/PDF no servidor.
    anthropic_api_key: str = field(default_factory=lambda: os.getenv("ANTHROPIC_API_KEY", ""))
    anthropic_model: str = field(default_factory=lambda: os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5"))
    # Limite de leituras de recibos por IP e por hora (protege a tua fatura da API).
    payslip_reads_per_hour: int = field(default_factory=lambda: int(os.getenv("PAYSLIP_READS_PER_HOUR", "10")))
    environment: str = field(default_factory=lambda: os.getenv("ENVIRONMENT", "development"))
    # Endereço(s) da app no Cloudflare Pages, separados por vírgulas (ex.: https://folgaplus.pages.dev)
    allowed_origins: tuple[str, ...] = field(default_factory=lambda: tuple(
        o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()))
    # Endereço público da app (para o link "Abrir app" no painel). Vazio = a app servida por este servidor.
    app_url: str = field(default_factory=lambda: os.getenv("APP_URL", "/"))

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


settings = Settings()
