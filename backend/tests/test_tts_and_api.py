from __future__ import annotations

from pathlib import Path


def test_end_to_end_upload_crud_export_search_and_tts_cache(client):
    # 1. Health check
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["database"] == "connected"

    # 2. Upload sample novel txt
    sample_path = Path(__file__).resolve().parents[2] / "samples" / "novel_lighthouse.txt"
    with sample_path.open("rb") as f:
        up = client.post(
            "/api/books/upload",
            files={"file": ("novel_lighthouse.txt", f, "text/plain")},
            data={"generation_mode": "novel", "auto_generate": "true"},
        )
    assert up.status_code == 200
    body = up.json()
    book_id = body["book"]["id"]
    assert body["book"]["title"] == "The Keeper of Saltwind Point"
    assert body["generation"]["inserted_annotations"] >= 3

    # 3. Verify EPUB endpoint returns valid zip bytes
    epub_resp = client.get(f"/api/books/{book_id}/epub")
    assert epub_resp.status_code == 200
    assert epub_resp.content[:2] == b"PK"

    # 4. Study pack + batch CFI update MUST NOT flip state to edited
    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    first_ann = sp["annotations"][0]
    ann_id = first_ann["id"]
    assert first_ann["state"] == "active"

    cfi_res = client.post(
        f"/api/books/{book_id}/annotations/batch-cfi",
        json=[{"id": ann_id, "cfi": "epubcfi(/6/4!/4/2/1:0,/4/2/1:10)"}],
    )
    assert cfi_res.status_code == 200
    assert cfi_res.json()["updated"] == 1

    sp_after_cfi = client.get(f"/api/books/{book_id}/study-pack").json()
    updated_ann = next(a for a in sp_after_cfi["annotations"] if a["id"] == ann_id)
    assert updated_ann["cfi"] == "epubcfi(/6/4!/4/2/1:0,/4/2/1:10)"
    assert updated_ann["state"] == "active"

    # 5. User edit + star + search + review markdown
    patch_res = client.patch(
        f"/api/annotations/{ann_id}",
        json={"short_gloss": "Edited Gloss Check", "starred": True},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["state"] == "edited"
    assert patch_res.json()["starred"] is True

    search_res = client.get("/api/search", params={"q": "Edited Gloss Check"})
    assert search_res.status_code == 200
    assert len(search_res.json()) == 1

    md_res = client.get("/api/export/review.md", params={"book_id": book_id})
    assert md_res.status_code == 200
    assert "Edited Gloss Check" in md_res.text

    # 6. Export .ann.json -> soft-delete -> re-import preserves deletion & edit
    exported = client.get(f"/api/books/{book_id}/export.ann.json").json()
    del_res = client.delete(f"/api/annotations/{ann_id}")
    assert del_res.status_code == 200

    imp_res = client.post(f"/api/books/{book_id}/import.ann.json", json=exported)
    assert imp_res.status_code == 200
    assert imp_res.json()["preserved_annotations"] >= 1

    sp_after_reimport = client.get(f"/api/books/{book_id}/study-pack").json()
    assert all(a["id"] != ann_id for a in sp_after_reimport["annotations"])

    # 7. TTS synthesize + cache hit verification
    tts1 = client.post("/api/tts/synthesize", json={"text": "Saltwind Point", "engine": "mock"})
    assert tts1.status_code == 200
    assert tts1.json()["cached"] is False
    cache_key = tts1.json()["cache_key"]

    tts2 = client.post("/api/tts/synthesize", json={"text": "Saltwind   Point", "engine": "mock"})
    assert tts2.status_code == 200
    assert tts2.json()["cached"] is True
    assert tts2.json()["cache_key"] == cache_key

    audio_resp = client.get(tts1.json()["audio_url"])
    assert audio_resp.status_code == 200
    assert audio_resp.content[:4] == b"RIFF"
