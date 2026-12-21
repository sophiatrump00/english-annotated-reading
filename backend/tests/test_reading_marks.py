from app.config import settings


def make_book(client, title):
    result = client.post("/api/books/from-text", json={
        "title": title, "text": "# One\n\nI run to the bank. Never mind.\n\n# Two\n\nI ran to the bank.",
        "auto_generate": False, "generation_mode": "novel",
    })
    result.raise_for_status()
    return result.json()["book"]["id"]


def mark(client, book, exact, gloss, scope="global", category="vocab"):
    response = client.post(f"/api/books/{book}/annotations", json={
        "exact": exact, "short_gloss": gloss, "note": gloss + "的笔记",
        "chapter_index": 0, "paragraph_id": "c01-p001",
        "category_key": category, "sync_scope": scope,
    })
    response.raise_for_status()
    return response.json()["id"]


def index(client, book):
    return client.get("/api/vocab/highlights", params={"book_id": book}).json()


def test_index_scope_details_inflections_and_settings(client, monkeypatch):
    monkeypatch.setattr(settings, "match_word_forms", "true")
    a, b = make_book(client, "A"), make_book(client, "B")
    run = mark(client, a, "run", "跑步")
    local = mark(client, a, "Never mind.", "没关系", "book", "rhetoric")
    phrase = mark(client, a, "to the bank", "到银行", category="free_mark")
    hits = {m["id"]: m for m in index(client, a)["marks"]}
    assert set(hits) == {run, local, phrase}
    assert {"runs", "ran", "running"} <= set(hits[run]["forms"])
    assert hits[local]["forms"] == hits[phrase]["forms"] == []
    assert "note" not in hits[run] and "short_gloss" not in hits[run]
    other = index(client, b)
    assert {m["id"] for m in other["marks"]} == {run, phrase}
    rows = client.get(f"/api/books/{b}/reading-marks", params={"ids": [run, local]}).json()
    assert len(rows) == 1 and rows[0]["note"] == "跑步的笔记" and rows[0]["book_title"] == "A"
    assert client.patch("/api/settings", json={"match_word_forms": "false"}).json()["match_word_forms"] is False
    disabled = index(client, b)
    assert all(not m["forms"] for m in disabled["marks"])
    assert disabled["version"] != other["version"]
    assert client.patch(f"/api/annotations/{local}", json={"sync_scope": "bad"}).status_code == 422
    client.patch(f"/api/annotations/{local}", json={"sync_scope": "global"}).raise_for_status()
    assert local in {m["id"] for m in index(client, b)["marks"]}


def test_per_sense_mastery_delete_and_backup_at_identical_position(client):
    a, b = make_book(client, "A"), make_book(client, "B")
    first = mark(client, a, "bank", "银行")
    second = mark(client, a, "bank", "河岸", "book")
    client.patch(f"/api/annotations/{first}", json={"mastery_level": 3}).raise_for_status()
    assert "bank" in index(client, a)["terms"]
    assert "bank" not in index(client, a)["mastered_terms"]
    assert "bank" in index(client, b)["mastered_terms"]
    backup = client.get(f"/api/books/{a}/export.ann.json").json()
    for _ in range(2):
        client.post(f"/api/books/{b}/import.ann.json", json=backup).raise_for_status()
        rows = client.get(f"/api/books/{b}/study-pack").json()["annotations"]
        assert len(rows) == 2
        assert {(r["short_gloss"], r["sync_scope"], r["mastery_level"]) for r in rows} == {
            ("银行", "global", 3), ("河岸", "book", 0)
        }
    client.delete(f"/api/annotations/{second}").raise_for_status()
    assert second not in {m["id"] for m in index(client, a)["marks"]}
    assert client.get(f"/api/books/{a}/reading-marks", params={"ids": [second]}).json() == []
    assert client.get("/api/srs/summary", params={"book_id": a}).json()["total_vocab"] == 1
    original = client.get(f"/api/books/{a}/study-pack").json()["annotations"]
    assert len(original) == 1 and original[0]["note"] == "银行的笔记"
