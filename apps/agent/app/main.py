import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import OperationalError

from app.core.config import settings
from app.routers.chat import router as chat_router
from app.db import model  # noqa: F401  (registers the tables on Base)
from app.db.connection import Base, engine
from app.db.migrations import upgrade
from app.services.ingestion import ingest_knowledge

logger = logging.getLogger("uvicorn.error")  # shown in docker logs, unlike the root logger


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Postgres may still be starting, so retry for a while.
    for attempt in range(30):
        try:
            Base.metadata.create_all(bind=engine)
            upgrade(engine)
            break
        except OperationalError:
            if attempt == 29:
                raise
            time.sleep(1)

    # The knowledge base is optional for the rest of the agent: if it can't
    # be loaded (Gemini unreachable, bad key...), start anyway.
    try:
        added = ingest_knowledge()
        if added:
            logger.info("Knowledge base: added %d documents", added)
    except Exception:
        logger.exception("Knowledge base could not be loaded; search_knowledge will return nothing")
    yield


app = FastAPI(lifespan=lifespan)

# Only the platform's own pages may call this service from a browser.
# Credentials are allowed so the platform frontend can send the session cookie.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(chat_router)


@app.get("/health")
def health():
    return {"status": "ok"}
