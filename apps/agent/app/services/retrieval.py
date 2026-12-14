from app.services.chroma import collection
from app.services.embeddings import create_embeddings


def retrieve_context(question: str, top_k: int = 3) -> str:
    query_embedding = create_embeddings(question)

    results = collection.query(
        query_embeddings=[query_embedding],
        n_results=top_k,
    )

    documents = results["documents"][0]

    return "\n\n".join(documents)