from google import genai
from app.core.config import settings


client = genai.Client(api_key=settings.gemini_api_key)


def create_embeddings(text: str)-> list[float]:
    result = client.models.embed_content(
        model="gemini-embedding-2",
        contents=text,
    )
    return result.embeddings[0].values