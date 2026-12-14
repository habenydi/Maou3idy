from google import genai
from app.core.config import settings
from google.genai import errors, types
import httpx

MAX_TOKEN = 1000000
MODEL = "gemini-3.5-flash-lite"


# Fail fast instead of letting the SDK retry silently for a long time.
client = genai.Client(
    api_key=settings.gemini_api_key,
    http_options=types.HttpOptions(
        timeout=30_000,  # ms
        retry_options=types.HttpRetryOptions(attempts=2),
    ),
)


class TokenLimitReached(Exception):
    pass


class LLMUnavailable(Exception):
    """Gemini is overloaded, rate limited or timed out."""


def generate(contents, system_prompt: str | None = None, tools: list | None = None) -> types.GenerateContentResponse:
    """One model turn. `tools` are Python functions: Gemini builds their schema
    from the type hints and docstrings. Automatic calling is off, the agent
    decides whether and how each call is executed."""
    config = types.GenerateContentConfig(
        system_instruction=system_prompt,
        tools=tools or None,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )
    try:
        count = client.models.count_tokens(model=MODEL, contents=contents)
        if count.total_tokens > MAX_TOKEN:
            raise TokenLimitReached()
        return client.models.generate_content(model=MODEL, contents=contents, config=config)
    except errors.APIError as e:
        raise LLMUnavailable(str(e)) from e
    except httpx.TimeoutException as e:
        raise LLMUnavailable("Gemini request timed out") from e


def ask_llm(contents, system_prompt: str | None = None) -> str:
    return generate(contents, system_prompt).text or ""
