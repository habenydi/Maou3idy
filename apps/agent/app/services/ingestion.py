import json

from app.services.chroma import collection
from app.services.embeddings import create_embeddings


def ingest_knowledge(path: str = "knowledge.json") -> int:
    """Load the knowledge base into ChromaDB.

    Each top-level section of the file (platform, appointments, faq, ...)
    becomes one document: its name is the title, its data the text.

    Skipped (returns 0) when every section is already stored, so restarts
    don't redo it. Otherwise all embeddings are computed first and written
    in one upsert: a failure part-way stores nothing, and a base left
    partial by an older run is completed. Returns how many documents were
    written.
    """
    with open(path, "r", encoding="utf-8") as file:
        knowledge = json.load(file)

    if collection.count() >= len(knowledge):
        return 0

    ids = list(knowledge)
    texts = [f"{section}\n{json.dumps(data, indent=2, ensure_ascii=False)}" for section, data in knowledge.items()]
    embeddings = [create_embeddings(text) for text in texts]

    collection.upsert(
        ids=ids,
        documents=texts,
        embeddings=embeddings,
        metadatas=[{"title": section} for section in ids],
    )
    return len(ids)
