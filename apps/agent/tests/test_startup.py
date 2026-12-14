import json
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

import app.main
import app.services.ingestion as ingestion


def test_ingest_skips_when_populated(monkeypatch):
    collection = MagicMock()
    collection.count.return_value = len(json.load(open("knowledge.json")))
    embed = MagicMock()
    monkeypatch.setattr(ingestion, "collection", collection)
    monkeypatch.setattr(ingestion, "create_embeddings", embed)

    assert ingestion.ingest_knowledge() == 0
    embed.assert_not_called()
    collection.upsert.assert_not_called()


def empty_collection(monkeypatch):
    collection = MagicMock()
    collection.count.return_value = 0
    monkeypatch.setattr(ingestion, "collection", collection)
    monkeypatch.setattr(ingestion, "create_embeddings", lambda text: [0.0])
    return collection


def test_ingest_adds_one_document_per_section(monkeypatch, tmp_path):
    knowledge = tmp_path / "knowledge.json"
    knowledge.write_text(json.dumps({
        "reviews": {"description": "Patients rate doctors from 1 to 5."},
        "faq": [{"question": "How do I book?", "answer": "Pick a free slot."}],
    }))
    collection = empty_collection(monkeypatch)

    assert ingestion.ingest_knowledge(str(knowledge)) == 2
    written = collection.upsert.call_args.kwargs
    assert written["ids"] == ["reviews", "faq"]
    assert written["metadatas"] == [{"title": "reviews"}, {"title": "faq"}]
    assert "Patients rate doctors from 1 to 5." in written["documents"][0]
    assert "Pick a free slot." in written["documents"][1]


def test_ingest_reads_the_real_knowledge_file(monkeypatch):
    collection = empty_collection(monkeypatch)

    added = ingestion.ingest_knowledge()

    sections = json.load(open("knowledge.json"))
    assert added == len(sections) == len(collection.upsert.call_args.kwargs["ids"])


def test_startup_survives_ingest_failure(monkeypatch):
    def broken(*_args, **_kwargs):
        raise RuntimeError("Gemini unreachable")

    monkeypatch.setattr(app.main, "ingest_knowledge", broken, raising=False)

    with TestClient(app.main.app) as c:
        assert c.get("/health").json() == {"status": "ok"}


def test_partial_knowledge_base_is_completed(monkeypatch):
    """A load interrupted earlier (4 of 9 sections) is redone on the next start."""
    collection = empty_collection(monkeypatch)
    collection.count.return_value = 4

    added = ingestion.ingest_knowledge()

    sections = json.load(open("knowledge.json"))
    assert added == len(sections)
    upserted = [i for call in collection.upsert.call_args_list for i in call.kwargs["ids"]]
    assert sorted(upserted) == sorted(sections)


def test_embeddings_failure_stores_nothing(monkeypatch, tmp_path):
    """All embeddings are computed before anything is written: no partial base."""
    knowledge = tmp_path / "knowledge.json"
    knowledge.write_text(json.dumps({"a": {"x": 1}, "b": {"y": 2}}))
    collection = empty_collection(monkeypatch)
    calls = iter([[0.0], RuntimeError("rate limited")])

    def flaky(text):
        result = next(calls)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(ingestion, "create_embeddings", flaky)

    try:
        ingestion.ingest_knowledge(str(knowledge))
    except RuntimeError:
        pass
    collection.add.assert_not_called()
    collection.upsert.assert_not_called()
