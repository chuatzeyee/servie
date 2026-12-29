import logging
import re
import secrets
from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import Field
from pydantic_settings import BaseSettings

log = logging.getLogger(__name__)

MIN_SECRET = 32
# published examples long enough to pass for a real key
WELL_KNOWN_SECRETS = frozenset({
    "09d25e094faa6ca2556c818166b7a9563b93f7099f6f0f4caa6cf63b88e8d3e7",  # FastAPI's documentation
})
VERSIONED = re.compile(r"/v\d[^/]*(/openai)?$")  # https://api.example.com/v1, .../v1beta/openai


def _is_address(url: str) -> bool:
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.netloc)


class Settings(BaseSettings):
    app_name: str = "SVCLand"
    # signs the sign-ins. Empty: refused in production, elsewhere a random one until the next start
    secret_key: str = Field(default="", repr=False)
    environment: str = "dev"  # "prod" makes a weak/absent SECRET_KEY fatal
    expose_docs: bool = True  # set false in prod to hide Swagger/OpenAPI
    access_token_hours: int = 12
    database_url: str = "sqlite:///./svcland.db"
    # empty: the pack's own (app.org_profile); Admin settings win over both
    allowed_email_domain: str = ""
    cors_origins: str = "http://localhost:4200"
    # IMPORTS_AT_ONCE: ticket files read at the same time, each by a process of up to 384 MB (app.sheets).
    # Use 1 on a server with 1 GB of memory
    imports_at_once: int = Field(default=2, ge=1)
    # AI provider: "local" (built in), "azure" (Azure OpenAI) or "openai" (any OpenAI-compatible service)
    ai_provider: str = "local"
    azure_speech_key: str = ""
    azure_speech_region: str = ""
    azure_openai_endpoint: str = ""
    azure_openai_key: str = Field(default="", repr=False)
    azure_openai_deployment: str = ""
    ai_base_url: str = ""  # AI_PROVIDER=openai: https://api.example.com/v1 or http://localhost:11434/v1
    ai_api_key: str = Field(default="", repr=False)  # empty for a local server that needs none
    ai_model: str = ""
    # the IT help chatbot's model (app.ai.chat), separate from ai_provider: an Azure AI Foundry
    # resource or, with chat_api "openai", any address that ends in a version such as /v1
    chat_api: str = "anthropic"  # "anthropic" (Claude), "openai" (GPT) or "openai-plain" (never Azure)
    chat_endpoint: str = ""  # https://<resource>.services.ai.azure.com, or http://localhost:11434/v1
    chat_model: str = ""  # the deployment name
    # empty: the chatbot quotes its best source instead of answering (a plain address needs no key)
    chat_key: str = Field(default="", repr=False)
    # the ServiceNow instance, for links back to knowledge articles; empty: the pack's own, and
    # Admin settings win over both. Read it from app.org_profile (ticket_system_url)
    servicenow_url: str = ""
    # ServiceNow's "report an issue" record producer (the sys_id in its sp?id=sc_cat_item link) and the
    # variable its description goes in: 'Raise a ticket' opens it pre-filled. Empty: opens its home page
    servicenow_incident_item: str = ""
    servicenow_incident_field: str = "comments"
    # Power Automate "HTTP request received" trigger URL; empty disables posting
    webhook_url: str = ""

    model_config = {"env_file": ".env", "extra": "ignore"}

    @property
    def chat_plain(self) -> bool:
        """The chatbot's address is a plain OpenAI-compatible one (bearer key), not an Azure resource.
        With "openai" the version at its end tells: an Azure resource's address has none, since
        /openai/v1 is added to it. So a gateway in front of Azure whose own path ends in a version is
        read as plain too. "openai-plain" says it outright, for an address without a version."""
        return self.chat_api == "openai-plain" or (
            self.chat_api == "openai" and bool(VERSIONED.search(self.chat_endpoint.strip().rstrip("/"))))

    def _missing_ai(self) -> list[str]:
        return [name for name, good in (("AI_BASE_URL", _is_address(self.ai_base_url)),
                                        ("AI_MODEL", self.ai_model.strip())) if not good]

    def _missing_chat(self) -> list[str]:
        return [name for name, good in (("CHAT_ENDPOINT", _is_address(self.chat_endpoint)),
                                        ("CHAT_MODEL", self.chat_model.strip())) if not good]

    @property
    def ai_service_ready(self) -> bool:
        return self.ai_provider == "openai" and not self._missing_ai()

    @property
    def chat_ready(self) -> bool:
        return not self._missing_chat() if self.chat_plain else bool(self.chat_key)

    def ai_problems(self) -> list[str]:
        """What is wrong with the AI settings, by name and never by value; said once at start."""
        found = []
        if self.ai_provider not in ("local", "azure", "openai"):
            found.append("AI_PROVIDER must be local, azure or openai. The built-in version is used.")
        if self.ai_provider == "openai" and (missing := self._missing_ai()):
            found.append(f"AI_PROVIDER=openai needs {' and '.join(missing)} (the address starts with http:// or "
                         "https://). The built-in version is used.")
        if self.ai_provider == "azure" and not self.azure_openai_key:
            found.append("AI_PROVIDER=azure needs AZURE_OPENAI_KEY. The built-in version is used.")
        if self.chat_api not in ("anthropic", "openai", "openai-plain"):
            found.append("CHAT_API must be anthropic, openai or openai-plain, in lower case. "
                         "CHAT_ENDPOINT is used as an Azure address.")
        elif self.chat_plain and (missing := self._missing_chat()):
            found.append(f"CHAT_API={self.chat_api} needs {' and '.join(missing)} (the address starts with http:// or "
                         "https://). The chatbot quotes its best source instead.")
        elif (self.chat_api == "openai" and self.chat_endpoint and not self.chat_plain
                and ".azure.com" not in self.chat_endpoint):
            found.append("CHAT_ENDPOINT does not end in a version such as /v1, so it is used as an Azure address. "
                         "For any other service, set CHAT_API=openai-plain.")
        elif self.chat_endpoint and not self.chat_ready:
            found.append("CHAT_ENDPOINT is set without CHAT_KEY, so the chatbot quotes its best source instead. "
                         "For a service other than Azure, set CHAT_API=openai or openai-plain.")
        elif self.chat_api == "anthropic" and VERSIONED.search(self.chat_endpoint.strip().rstrip("/")):
            found.append("CHAT_API=anthropic adds its own path to CHAT_ENDPOINT, which already ends in a version such "
                         "as /v1. Remove the path for an Azure resource; for any other service, set CHAT_API=openai.")
        return found


def _is_weak(secret: str) -> bool:
    return len(secret) < MIN_SECRET or secret in WELL_KNOWN_SECRETS


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.environment == "prod":
        if _is_weak(settings.secret_key):
            raise RuntimeError(
                "SECRET_KEY must be set to a strong (>=32 char) value in production, not a published example"
            )
        if settings.expose_docs:
            raise RuntimeError("Set EXPOSE_DOCS=false in production")
    elif not settings.secret_key:
        settings = settings.model_copy(update={"secret_key": secrets.token_urlsafe(48)})
        log.warning("SECRET_KEY is not set: a random one is used, so everyone is signed out at the next start.")
    return settings
