from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from app.config import settings


def test_alembic_fresh_and_incremental_upgrade(tmp_path, monkeypatch):
    alembic_ini = Path(__file__).resolve().parents[1] / "alembic.ini"

    # 1. Fresh DB upgrade head
    fresh_db = tmp_path / "fresh.db"
    monkeypatch.setattr("app.database.DATABASE_URL", f"sqlite:///{fresh_db}")
    cfg_fresh = Config(str(alembic_ini))
    cfg_fresh.set_main_option("sqlalchemy.url", f"sqlite:///{fresh_db}")
    command.upgrade(cfg_fresh, "head")

    eng_fresh = create_engine(f"sqlite:///{fresh_db}")
    insp_fresh = inspect(eng_fresh)
    tables = set(insp_fresh.get_table_names())
    assert {"books", "annotations", "links", "entities", "paragraph_notes", "book_notes", "app_settings"}.issubset(tables)
    ann_cols = {c["name"] for c in insp_fresh.get_columns("annotations")}
    assert {"context_sentence", "tags", "extra_data", "mastery_level", "ease_factor", "interval_days", "review_count", "next_review_at"}.issubset(ann_cols)

    # 2. Existing 0002 DB with pre-existing data -> upgrade to 0003 preserves rows
    inc_db = tmp_path / "incremental.db"
    monkeypatch.setattr("app.database.DATABASE_URL", f"sqlite:///{inc_db}")
    cfg_inc = Config(str(alembic_ini))
    cfg_inc.set_main_option("sqlalchemy.url", f"sqlite:///{inc_db}")
    command.upgrade(cfg_inc, "0002_app_settings")

    con = sqlite3.connect(inc_db)
    con.execute(
        "INSERT INTO books (id, title, author, source_type, generation_mode, epub_path, content_fingerprint, reading_progress, preferences, status, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("11111111-1111-1111-1111-111111111111", "Legacy Book", "Author", "txt", "article", "/tmp/leg.epub", "fp1", "{}", "{}", "ready", "2026-12-14T00:00:00Z"),
    )
    con.execute(
        "INSERT INTO annotations (id, book_id, category_key, chapter_index, paragraph_id, exact, prefix, suffix, short_gloss, note, sentence_zh, starred, origin, state, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("22222222-2222-2222-2222-222222222222", "11111111-1111-1111-1111-111111111111", "vocab", 0, "c01-p001", "resilient", "", "", "有韧性的", "legacy note", "", 1, "user", "active", "2026-12-14T00:00:00Z"),
    )
    con.commit()
    con.close()

    command.upgrade(cfg_inc, "head")
    eng_inc = create_engine(f"sqlite:///{inc_db}")
    with eng_inc.connect() as conn:
        row = conn.execute(
            text("SELECT exact, mastery_level, ease_factor, tags, extra_data FROM annotations WHERE exact = 'resilient'")
        ).fetchone()
        assert row is not None
        assert row[0] == "resilient"
        assert row[1] == 0
        assert float(row[2]) == 2.5
        assert json.loads(row[3]) == []
        assert json.loads(row[4]) == {}


def test_from_text_4layer_notes_merge_vocab_srs_and_exports(client, tmp_path):
    # 1. Create book from plain text
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Urban Microclimates Essay",
            "author": "Test Author",
            "generation_mode": "article",
            "auto_generate": True,
            "text": (
                "# Chapter 1\n\n"
                "Traditional stone walls act as passive thermal batteries during hot afternoons. "
                "This resilient architecture remains inexplicably forgiving even when modern grids falter.\n"
            ),
        },
    )
    assert res.status_code == 200
    book_data = res.json()["book"]
    book_id = book_data["id"]
    assert book_data["title"] == "Urban Microclimates Essay"

    # 2. Create user annotation with context, tags, extra_data
    ann_res = client.post(
        f"/api/books/{book_id}/annotations",
        json={
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "resilient",
            "short_gloss": "有韧性的；可快速恢复的",
            "note": "**用法**：常修饰系统或建筑结构。",
            "sentence_zh": "这种充满韧性的建筑结构依然表现得格外宜人。",
            "context_sentence": "This resilient architecture remains inexplicably forgiving even when modern grids falter.",
            "tags": ["写作高阶词", "建筑"],
            "extra_data": {"phonetic": "/rɪˈzɪl.jənt/", "my_examples": ["Cities need resilient infrastructure."]},
            "starred": True,
        },
    )
    assert ann_res.status_code == 200
    ann_id = ann_res.json()["id"]
    assert ann_res.json()["tags"] == ["写作高阶词", "建筑"]

    # 3. Create ParagraphNote (Layer 3) & BookNote (Layer 4)
    pn_res = client.post(
        f"/api/books/{book_id}/paragraph-notes",
        json={
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "summary_zh": "传统石墙具备被动蓄热调节能力。",
            "note": "开篇对比传统民居与现代电网。",
            "tags": ["核心论点"],
        },
    )
    assert pn_res.status_code == 200
    pn_id = pn_res.json()["id"]

    bn_res = client.post(
        f"/api/books/{book_id}/notes",
        json={
            "scope": "chapter",
            "chapter_index": 0,
            "title": "第 1 章读后复述",
            "content": "### 核心复述\n- **热惰性**帮助传统建筑降温。",
            "note_type": "retelling",
        },
    )
    assert bn_res.status_code == 200

    # Verify study-pack includes layers 1-4
    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    assert len(sp["paragraph_notes"]) == 1
    assert len(sp["book_notes"]) == 1

    # 4. Smart merge .ann.json preserves user-created ParagraphNote & Annotation
    exported = client.get(f"/api/books/{book_id}/export.ann.json").json()
    assert len(exported["paragraph_notes"]) == 1
    assert len(exported["book_notes"]) == 1

    # Try overwriting user paragraph note via import
    merge_res = client.post(
        f"/api/books/{book_id}/import.ann.json",
        json={
            "annotations": [],
            "links": [],
            "entities": [],
            "paragraph_notes": [
                {
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "summary_zh": "试图覆盖用户段批注（不应生效）",
                    "note": "overwrite",
                }
            ],
            "book_notes": [],
        },
    )
    assert merge_res.status_code == 200
    assert merge_res.json()["preserved_paragraph_notes"] == 1
    sp_after = client.get(f"/api/books/{book_id}/study-pack").json()
    assert sp_after["paragraph_notes"][0]["summary_zh"] == "传统石墙具备被动蓄热调节能力。"

    # Patch paragraph note
    pn_patch = client.patch(f"/api/paragraph-notes/{pn_id}", json={"summary_zh": "传统石墙具备被动蓄热调节能力（已精修）。"})
    assert pn_patch.status_code == 200

    # 5. Vocab center + occurrences + notes
    vocab_list = client.get("/api/vocab", params={"tab": "vocab", "tag": "写作高阶词"}).json()
    assert any(v["id"] == ann_id for v in vocab_list)

    occ = client.get("/api/vocab/occurrences", params={"term": "resilient"}).json()
    assert len(occ) >= 1
    assert occ[0]["book_title"] == "Urban Microclimates Essay"

    all_notes = client.get("/api/notes", params={"book_id": book_id}).json()
    assert len(all_notes["book_notes"]) == 1
    assert len(all_notes["paragraph_notes"]) == 1

    # 6. SRS Summary, Queue & SM-2 Review
    sum_before = client.get("/api/srs/summary", params={"book_id": book_id}).json()
    assert sum_before["due_count"] >= 1

    queue = client.get("/api/srs/queue", params={"book_id": book_id}).json()
    assert any(q["id"] == ann_id for q in queue)

    rev1 = client.post(f"/api/srs/review/{ann_id}", json={"rating": 3}).json()
    assert rev1["review_count"] == 1
    assert rev1["interval_days"] == 1
    assert rev1["mastery_level"] >= 2

    rev2 = client.post(f"/api/srs/review/{ann_id}", json={"rating": 4}).json()
    assert rev2["review_count"] == 2
    assert rev2["mastery_level"] == 3
    assert rev2["interval_days"] >= 4

    # 7. Multi-format exports
    anki_tsv = client.get("/api/export/anki", params={"book_id": book_id, "format": "tsv"})
    assert anki_tsv.status_code == 200
    assert "{{c1::resilient}}" in anki_tsv.text

    anki_csv = client.get("/api/export/anki", params={"book_id": book_id, "format": "csv"})
    assert anki_csv.status_code == 200
    assert "ClozeSentence" in anki_csv.text

    bom_csv = client.get("/api/export/csv", params={"book_id": book_id})
    assert bom_csv.status_code == 200
    assert bom_csv.content.startswith(b"\xef\xbb\xbf")
    assert "resilient" in bom_csv.text

    wordlist = client.get("/api/export/wordlist.txt", params={"book_id": book_id})
    assert wordlist.status_code == 200
    assert "resilient" in wordlist.text

    guide_md = client.get("/api/export/book-notes.md", params={"book_id": book_id})
    assert guide_md.status_code == 200
    assert "# 英语精读讲义与读书笔记" in guide_md.text
    assert "第 1 章读后复述" in guide_md.text
    assert "resilient" in guide_md.text

    # 8. Gemini prompt template setting
    patched = client.patch(
        "/api/settings",
        json={"gemini_prompt_template": "Analyze {selection} in {book_title}: {context}"},
    )
    assert patched.status_code == 200
    assert patched.json()["gemini_prompt_template"] == "Analyze {selection} in {book_title}: {context}"

    # 9. Dictionary cache lookup returns Merriam-Webster URL cleanly
    cache_file = settings.data_dir / "dict_cache.json"
    cache_file.write_text(
        json.dumps(
            {
                "resilient": {
                    "phonetic": "/rɪˈzɪl.jənt/",
                    "audio_url": "",
                    "meanings": [
                        {"partOfSpeech": "adjective", "definitions": [{"definition": "Able to recover quickly."}]}
                    ],
                }
            }
        ),
        encoding="utf-8",
    )
    dict_res = client.get("/api/dictionary/resilient")
    assert dict_res.status_code == 200
    djson = dict_res.json()
    assert djson["phonetic"] == "/rɪˈzɪl.jənt/"
    assert djson["mw_url"] == "https://www.merriam-webster.com/dictionary/resilient"
