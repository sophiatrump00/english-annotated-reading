from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from app.config import settings
from app.services.dictionary_service import clear_memory_dict_cache


def test_alembic_0005_upgrade_backfill_and_downgrade(tmp_path, monkeypatch):
    alembic_ini = Path(__file__).resolve().parents[1] / "alembic.ini"
    db_file = tmp_path / "m0005.db"
    monkeypatch.setattr("app.database.DATABASE_URL", f"sqlite:///{db_file}")
    cfg = Config(str(alembic_ini))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_file}")
    command.upgrade(cfg, "0004_catalog_imports")

    con = sqlite3.connect(db_file)
    con.execute(
        "INSERT INTO books (id, title, author, source_type, generation_mode, epub_path, content_fingerprint, reading_progress, preferences, status, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("11111111-1111-1111-1111-111111111111", "HP", "JKR", "md", "novel", "/tmp/hp.epub", "fp_hp", "{}", "{}", "ready", "2026-12-20T00:00:00Z"),
    )
    # Untouched external vocab -> should NOT enter personal review
    con.execute(
        "INSERT INTO annotations (id, book_id, category_key, chapter_index, paragraph_id, exact, prefix, suffix, short_gloss, note, sentence_zh, context_sentence, tags, extra_data, mastery_level, ease_factor, interval_days, review_count, next_review_at, starred, origin, state, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("22222222-2222-2222-2222-222222222221", "11111111-1111-1111-1111-111111111111", "vocab", 0, "c01-p001", "drills", "", "", "钻具", "", "", "", "[]", "{}", 0, 2.5, 0, 0, None, 0, "external", "active", "2026-12-20T00:00:00Z"),
    )
    # External vocab WITH review history -> MUST stay in personal review
    con.execute(
        "INSERT INTO annotations (id, book_id, category_key, chapter_index, paragraph_id, exact, prefix, suffix, short_gloss, note, sentence_zh, context_sentence, tags, extra_data, mastery_level, ease_factor, interval_days, review_count, next_review_at, starred, origin, state, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("22222222-2222-2222-2222-222222222222", "11111111-1111-1111-1111-111111111111", "vocab", 0, "c01-p001", "beefy", "", "", "结实的", "", "", "", "[]", "{}", 2, 2.5, 1, 1, None, 0, "external", "active", "2026-12-20T00:00:00Z"),
    )
    # Starred literary sentence -> should NOT enter personal vocab review
    con.execute(
        "INSERT INTO annotations (id, book_id, category_key, chapter_index, paragraph_id, exact, prefix, suffix, short_gloss, note, sentence_zh, context_sentence, tags, extra_data, mastery_level, ease_factor, interval_days, review_count, next_review_at, starred, origin, state, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("22222222-2222-2222-2222-222222222223", "11111111-1111-1111-1111-111111111111", "rhetoric", 0, "c01-p001", "cold humor", "", "", "冷面幽默", "", "", "", "[]", "{}", 0, 2.5, 0, 0, None, 1, "external", "active", "2026-12-20T00:00:00Z"),
    )
    con.commit()
    con.close()

    command.upgrade(cfg, "head")
    eng = create_engine(f"sqlite:///{db_file}")
    with eng.connect() as conn:
        rows = {
            r[0]: bool(r[1])
            for r in conn.execute(text("SELECT exact, in_personal_review FROM annotations")).fetchall()
        }
        assert rows["drills"] is False
        assert rows["beefy"] is True
        assert rows["cold humor"] is False
        pv = conn.execute(text("SELECT pack_version FROM books")).scalar()
        assert pv == 1

    # Verify clean downgrade back to 0004
    command.downgrade(cfg, "0004_catalog_imports")
    insp = inspect(eng)
    ann_cols = {c["name"] for c in insp.get_columns("annotations")}
    book_cols = {c["name"] for c in insp.get_columns("books")}
    assert "in_personal_review" not in ann_cols
    assert "preset_snapshot" not in ann_cols
    assert "pack_version" not in book_cols


def test_default_reading_mode_and_chapter_study_pack_parity(client):
    # Create a 3-chapter novel (Ch 1 has annotations & cross-chapter link, Ch 2 is empty, Ch 3 has end of link)
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Three Chapter Novel",
            "generation_mode": "novel",
            "auto_generate": False,
            "text": (
                "# Chapter 1\n\n"
                "Mr. Dursley was the director of a firm called Grunnings, which made drills. "
                "They didn't hold with such nonsense.\n\n"
                "# Chapter 2\n\n"
                "An ordinary quiet afternoon passed without a single note.\n\n"
                "# Chapter 3\n\n"
                "Later that night the peculiar owls returned over the hedges.\n"
            ),
            "study_pack": {
                "annotations": [
                    {
                        "category_key": "nuance",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "drills",
                        "short_gloss": "钻具",
                        "note": "这里指公司生产的机械钻具。",
                    },
                    {
                        "category_key": "idiom",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "didn't hold with",
                        "short_gloss": "很不以为然",
                        "note": "常用于否定语境。",
                    },
                    {
                        "category_key": "rhetoric",
                        "chapter_index": 2,
                        "paragraph_id": "c03-p001",
                        "exact": "peculiar owls",
                        "short_gloss": "怪异的猫头鹰",
                        "note": "呼应前文伏笔。",
                        "extra_data": {
                            "appreciation": {
                                "craft_tags": ["伏笔", "反差"],
                                "plain_rewrite": "Strange birds came back at night.",
                                "why_it_works": "peculiar 带着克制的英式警惕感。",
                                "takeaway": "用不寻常的小词暗示超自然。",
                            }
                        },
                    },
                ],
                "links": [
                    {
                        "link_type": "coreference",
                        "label": "intra-ch1",
                        "from_chapter": 0,
                        "from_pid": "c01-p001",
                        "from_exact": "drills",
                        "to_chapter": 0,
                        "to_pid": "c01-p001",
                        "to_exact": "nonsense",
                    },
                    {
                        "link_type": "foreshadow",
                        "label": "cross-ch1-ch3",
                        "from_chapter": 0,
                        "from_pid": "c01-p001",
                        "from_exact": "nonsense",
                        "to_chapter": 2,
                        "to_pid": "c03-p001",
                        "to_exact": "peculiar owls",
                    },
                ],
                "entities": [
                    {"name": "Mr. Dursley", "entity_type": "Character", "summary": "Grunnings director", "first_paragraph_id": "c01-p001"}
                ],
            },
        },
    )
    assert res.status_code == 200
    book = res.json()["book"]
    book_id = book["id"]
    # Novel MUST default to immersive (light reading)
    assert book["preferences"]["mode"] == "immersive"

    # Article MUST default to intensive
    art = client.post(
        "/api/books/from-text",
        json={"title": "Essay", "generation_mode": "article", "auto_generate": False, "text": "# Sec 1\n\nHello world."},
    ).json()["book"]
    assert art["preferences"]["mode"] == "intensive"

    # Check reader/meta + ETag 304
    meta_r = client.get(f"/api/books/{book_id}/reader/meta")
    assert meta_r.status_code == 200
    meta = meta_r.json()
    assert meta["chapter_count"] == 3
    assert meta["entities_count"] == 1
    assert meta["appreciation_count"] == 1
    etag = meta_r.headers.get("etag")
    assert etag
    assert client.get(f"/api/books/{book_id}/reader/meta", headers={"If-None-Match": etag}).status_code == 304

    # Full study pack vs union of chapters
    full = client.get(f"/api/books/{book_id}/study-pack").json()
    ch_ann_ids = set()
    ch_link_ids = set()
    for i in range(meta["chapter_count"]):
        r = client.get(f"/api/books/{book_id}/study-pack/chapters/{i}")
        assert r.status_code == 200
        d = r.json()
        # Intra-chapter link must NOT be duplicated within chapter 0
        link_ids = [l["id"] for l in d["links"]]
        assert len(link_ids) == len(set(link_ids))
        ch_ann_ids.update(a["id"] for a in d["annotations"])
        ch_link_ids.update(link_ids)
        if i == 1:
            assert d["annotations"] == []
            assert d["links"] == []
        if i == 2:
            # Cross-chapter link visible on destination chapter too
            assert any(l["label"] == "cross-ch1-ch3" for l in d["links"])

    assert ch_ann_ids == {a["id"] for a in full["annotations"]}
    assert ch_link_ids == {l["id"] for l in full["links"]}

    # Out-of-bounds chapter returns 404
    assert client.get(f"/api/books/{book_id}/study-pack/chapters/99").status_code == 404
    assert client.get(f"/api/books/{book_id}/study-pack/chapters/-1").status_code == 404

    # Paginated entities & appreciations
    ents = client.get(f"/api/books/{book_id}/entities").json()
    assert ents["total"] == 1 and ents["items"][0]["name"] == "Mr. Dursley"
    apps = client.get(f"/api/books/{book_id}/appreciations").json()
    assert apps["total"] == 1 and apps["items"][0]["exact"] == "peculiar owls"

    # Separate personal review: bulk external vocab NOT in SRS queue yet
    srs = client.get("/api/srs/summary", params={"book_id": book_id}).json()
    assert srs["due_count"] == 0
    prev = client.get("/api/srs/migration-preview").json()
    assert prev["untracked_external"] >= 2

    drills_id = next(a["id"] for a in full["annotations"] if a["exact"] == "drills")
    rhet_id = next(a["id"] for a in full["annotations"] if a["exact"] == "peculiar owls")

    # Starring a literary sentence does NOT add it to vocab SRS
    client.patch(f"/api/annotations/{rhet_id}", json={"starred": True})
    assert client.get("/api/srs/summary", params={"book_id": book_id}).json()["due_count"] == 0

    # Explicitly adding drills to personal review puts it into SRS and highlights
    client.patch(f"/api/annotations/{drills_id}", json={"in_personal_review": True})
    assert client.get("/api/srs/summary", params={"book_id": book_id}).json()["due_count"] == 1
    hl = client.get("/api/vocab/highlights").json()
    assert "drills" in hl["terms"]


def test_appreciation_inline_edit_auto_enrich_isolation_and_preset_restore(client):
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Appreciation Book",
            "generation_mode": "novel",
            "auto_generate": False,
            "text": "# Ch1\n\nNo owls flew past the impenetrable hedge that morning.\n",
            "study_pack": {
                "annotations": [
                    {
                        "category_key": "rhetoric",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "No owls flew past the impenetrable hedge",
                        "short_gloss": "反讽留白",
                        "note": "原始语境笔记",
                        "tags": ["幽默"],
                        "extra_data": {
                            "appreciation": {
                                "craft_tags": ["冷面幽默", "反差"],
                                "plain_rewrite": "It was a normal morning.",
                                "why_it_works": "原始妙处拆解",
                                "takeaway": "用异常细节暗示心理。",
                            }
                        },
                    },
                    {
                        "category_key": "vocab",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "impenetrable",
                        "short_gloss": "密不透风的",
                        "note": "",
                    },
                ]
            },
        },
    )
    book_id = res.json()["book"]["id"]
    anns = client.get(f"/api/books/{book_id}/study-pack").json()["annotations"]
    app_ann = next(a for a in anns if a["category_key"] == "rhetoric")
    word_ann = next(a for a in anns if a["exact"] == "impenetrable")

    # 1. Auto-enrichment MUST NOT mark annotation as "edited"
    enriched = client.patch(
        f"/api/annotations/{word_ann['id']}",
        json={
            "is_auto_enrichment": True,
            "extra_data": {"phonetic": "/ɪmˈpɛnɪtɹəbəl/", "pos": "adj"},
        },
    ).json()
    assert enriched["state"] == "active"
    assert enriched["extra_data"]["phonetic"] == "/ɪmˈpɛnɪtɹəbəl/"

    # 2. Field-level concurrent merges on appreciation card preserve each other
    client.patch(
        f"/api/annotations/{app_ann['id']}",
        json={"extra_data": {"appreciation": {"why_it_works": "我的新版妙处拆解"}}},
    )
    client.patch(
        f"/api/annotations/{app_ann['id']}",
        json={"extra_data": {"my_examples": ["An impenetrable silence fell."]}},
    )
    after = client.patch(
        f"/api/annotations/{app_ann['id']}",
        json={"extra_data": {"appreciation": {"takeaway": "新版迁移笔法"}}},
    ).json()
    assert after["state"] == "edited"
    assert after["extra_data"]["appreciation"]["why_it_works"] == "我的新版妙处拆解"
    assert after["extra_data"]["appreciation"]["takeaway"] == "新版迁移笔法"
    assert after["extra_data"]["appreciation"]["plain_rewrite"] == "It was a normal morning."
    assert after["extra_data"]["my_examples"] == ["An impenetrable silence fell."]

    # 3. Re-import updated pack preserves user edit AND saves latest_preset
    merge_res = client.post(
        f"/api/books/{book_id}/import.ann.json",
        json={
            "annotations": [
                {
                    "category_key": "rhetoric",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "No owls flew past the impenetrable hedge",
                    "short_gloss": "反讽留白",
                    "note": "新包笔记",
                    "extra_data": {
                        "appreciation": {
                            "craft_tags": ["冷面幽默"],
                            "plain_rewrite": "It was a normal morning.",
                            "why_it_works": "新包里的妙处拆解",
                            "takeaway": "用异常细节暗示心理。",
                        }
                    },
                }
            ]
        },
    ).json()
    assert merge_res["preserved_annotations"] == 1

    preset = client.get(f"/api/annotations/{app_ann['id']}/preset").json()
    assert preset["has_preset"] is True
    assert preset["preset"]["appreciation"]["why_it_works"] == "原始妙处拆解"
    assert preset["latest_preset"]["appreciation"]["why_it_works"] == "新包里的妙处拆解"
    assert "why_it_works" in preset["diff_fields"]

    # 4. Restore single field ONLY (must NOT wipe takeaway, my_examples, or tags)
    rest = client.post(
        f"/api/annotations/{app_ann['id']}/restore-preset",
        json={"fields": ["why_it_works"]},
    ).json()
    assert rest["annotation"]["extra_data"]["appreciation"]["why_it_works"] == "原始妙处拆解"
    assert rest["annotation"]["extra_data"]["appreciation"]["takeaway"] == "新版迁移笔法"
    assert rest["annotation"]["extra_data"]["my_examples"] == ["An impenetrable silence fell."]
    assert rest["annotation"]["tags"] == ["幽默"]
    assert rest["previous_values"]["why_it_works"] == "我的新版妙处拆解"

    # 5. User-created annotation without preset returns has_preset=False
    u_ann = client.post(
        f"/api/books/{book_id}/annotations",
        json={"category_key": "vocab", "exact": "hedge", "short_gloss": "树篱"},
    ).json()
    assert client.get(f"/api/annotations/{u_ann['id']}/preset").json()["has_preset"] is False


def test_dictionary_lookup_context_priority_coinage_guard_and_errors(client):
    clear_memory_dict_cache()
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Dict Context Book",
            "generation_mode": "novel",
            "auto_generate": False,
            "text": "# Ch1\n\nHe made drills and didn't hold with unDursleyish nonsense.\n",
            "study_pack": {
                "annotations": [
                    {
                        "category_key": "nuance",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "drills",
                        "short_gloss": "钻具",
                        "note": "这里指钻具。",
                    },
                    {
                        "category_key": "idiom",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "didn't hold with",
                        "short_gloss": "很不以为然",
                        "note": "",
                    },
                ]
            },
        },
    )
    book_id = res.json()["book"]["id"]

    # 1. Context match returns drills="钻具" & hold -> enclosing phrase "didn't hold with"
    with patch("app.services.dictionary_service._fetch_wiktionary", new=AsyncMock(return_value=({}, "no_result"))), \
         patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=([], "no_result"))), \
         patch("app.services.dictionary_service._fetch_mymemory", new=AsyncMock(return_value=([], "no_result"))), \
         patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, "no_result"))):
        r_drills = client.post(
            "/api/dictionary/lookup",
            json={"term": "drills", "book_id": book_id, "chapter_index": 0, "paragraph_id": "c01-p001"},
        ).json()
        assert r_drills["sentence_match"]["short_gloss"] == "钻具"
        assert r_drills["sentence_match"]["has_chinese"] is True

        r_hold = client.post(
            "/api/dictionary/lookup",
            json={"term": "hold", "book_id": book_id, "chapter_index": 0, "paragraph_id": "c01-p001"},
        ).json()
        assert r_hold["enclosing_phrase"]["exact"] == "didn't hold with"
        assert r_hold["enclosing_phrase"]["short_gloss"] == "很不以为然"

        # Transparent coinage detection (no fabricated ancient etymology)
        r_coin = client.post(
            "/api/dictionary/lookup",
            json={"term": "unDursleyish", "modules": ["zh", "en", "morphology", "etymology"]},
        ).json()
        assert r_coin["morphology"]["status"] == "ok"
        assert r_coin["morphology"]["is_coinage"] is True
        assert [p["part"] for p in r_coin["morphology"]["parts"]] == ["un-", "Dursley", "-ish"]
        assert r_coin["etymology"]["status"] == "empty"

    # 2. Long sentence MUST be skipped with zero external dictionary links
    r_sent = client.post(
        "/api/dictionary/lookup",
        json={"term": "Mr. and Mrs. Dursley, of number four, Privet Drive, were proud to say that they were perfectly normal."},
    ).json()
    assert r_sent["skipped"] is True
    assert r_sent["external_links"] == {}
    assert r_sent["mw_url"] == ""

    # 3. Error modes: timeout / quota_exceeded / offline
    for err_status, expected_kw in [
        ("timeout", "超时"),
        ("quota_exceeded", "配额"),
        ("offline", "无法连接"),
    ]:
        clear_memory_dict_cache()
        with patch("app.services.dictionary_service._fetch_wiktionary", new=AsyncMock(return_value=({}, err_status))), \
             patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=([], err_status))), \
             patch("app.services.dictionary_service._fetch_mymemory", new=AsyncMock(return_value=([], err_status))), \
             patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, err_status))):
            r_err = client.post("/api/dictionary/lookup", json={"term": "nonexistentxyz"}).json()
            assert expected_kw in r_err["error_message"]

    # 4. Secrets never leaked in settings or dictionary responses
    client.patch("/api/settings", json={"oxford_app_id": "myid", "oxford_app_key": "super-secret-ox-key-9999"})
    s_resp = client.get("/api/settings").text
    assert "super-secret-ox-key-9999" not in s_resp
    assert not (settings.data_dir / "dict_cache.json").exists()


def test_offline_annotation_patch_conflict_detection(client):
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Conflict Book",
            "generation_mode": "article",
            "auto_generate": False,
            "text": "# Ch1\n\nResilient cities adapt quickly.\n",
        },
    )
    book_id = res.json()["book"]["id"]
    ann = client.post(
        f"/api/books/{book_id}/annotations",
        json={"category_key": "vocab", "exact": "Resilient", "short_gloss": "有韧性的"},
    ).json()
    aid = ann["id"]

    # Stale expected_updated_at (10s older) MUST return 409 with server_annotation
    stale_ts = "2020-01-01T00:00:00+00:00"
    conflict_res = client.patch(
        f"/api/annotations/{aid}",
        json={"short_gloss": "离线版本", "expected_updated_at": stale_ts},
    )
    assert conflict_res.status_code == 409
    body = conflict_res.json()
    assert body["detail"] == "conflict"
    assert body["server_annotation"]["short_gloss"] == "有韧性的"

    # Without expected_updated_at (explicit "keep mine"), update succeeds cleanly
    ok_res = client.patch(f"/api/annotations/{aid}", json={"short_gloss": "保留本机版本"})
    assert ok_res.status_code == 200
    assert ok_res.json()["short_gloss"] == "保留本机版本"


def test_zh_wiktionary_traditional_to_simplified_and_mymemory_fallback(client):
    from app.services.dictionary_service import (
        _clean_mymemory_candidate,
        _parse_zh_wiktionary_page,
        _to_simplified,
    )

    # 1. Traditional -> Simplified conversion
    assert _to_simplified("鑽孔、演練、訓練") == "钻孔、演练、训练"

    # 2. zh.wiktionary parser handles both ==英語== / ==英语==, #[[...]] & # [[...]], skips pure inflection lines
    sample_wt = (
        "==英語==\n"
        "===動詞===\n"
        "#[[鑽]]（孔），[[打]]（眼）\n"
        "#:''Drill a small hole.''\n"
        "#（進行）[[培訓]]，[[訓練]]；[[演習]]，[[操練]]\n"
        "===动词===\n"
        "# {{present participle of|en|arrest|nocat=1}}\n"
        "===形容词===\n"
        "# [[吸引]]人的\n"
        "==西班牙语==\n"
        "# 不可进入的\n"
    )
    parsed = _parse_zh_wiktionary_page("drill", sample_wt)
    assert len(parsed) == 3
    assert parsed[0]["pos"] == "verb"
    assert "钻" in parsed[0]["gloss"] and "鑽" not in parsed[0]["gloss"]
    assert "训练" in parsed[1]["gloss"] and "演习" in parsed[1]["gloss"]
    assert parsed[2]["pos"] == "adjective" and parsed[2]["gloss"] == "吸引人的"
    assert all(g["source"] == "中文维基词典 (CC BY-SA)" for g in parsed)

    # 3. MyMemory candidate noise filter
    assert _clean_mymemory_candidate("水泄不通") == "水泄不通"
    assert _clean_mymemory_candidate("已存在名为 {0} 的保留。") == ""
    assert _clean_mymemory_candidate("多行\n噪音文本") == ""
    assert _clean_mymemory_candidate("MYMEMORY WARNING: quota") == ""

    # 4. Fallback chain: zh.wiktionary fills in when en.wiktionary has no Chinese (MyMemory NOT called!)
    clear_memory_dict_cache()
    mm_mock = AsyncMock(return_value=([{"pos": "", "gloss": "机翻兜底", "sense_en": "", "source": "MyMemory 机器翻译（兜底）"}], "ok"))
    with patch("app.services.dictionary_service._fetch_wiktionary", new=AsyncMock(return_value=({}, "no_result"))), \
         patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=(parsed[:1], "ok"))), \
         patch("app.services.dictionary_service._fetch_mymemory", new=mm_mock), \
         patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, "no_result"))):
        r = client.post("/api/dictionary/lookup", json={"term": "drillword1"}).json()
        assert r["zh_glosses"][0]["source"] == "中文维基词典 (CC BY-SA)"
        assert mm_mock.await_count == 0

    # 5. Fallback chain: MyMemory runs ONLY when both Wiktionary sources have zero Chinese
    clear_memory_dict_cache()
    mm_mock2 = AsyncMock(return_value=([{"pos": "", "gloss": "水泄不通", "sense_en": "", "source": "MyMemory 机器翻译（兜底）"}], "ok"))
    with patch("app.services.dictionary_service._fetch_wiktionary", new=AsyncMock(return_value=({}, "no_result"))), \
         patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=([], "no_result"))), \
         patch("app.services.dictionary_service._fetch_mymemory", new=mm_mock2), \
         patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, "no_result"))):
        r2 = client.post("/api/dictionary/lookup", json={"term": "rareword2"}).json()
        assert mm_mock2.await_count == 1
        assert r2["zh_glosses"][0]["gloss"] == "水泄不通"
        assert "MyMemory" in r2["zh_glosses"][0]["source"]
        assert not (settings.data_dir / "dict_cache.json").exists()


def test_concurrent_annotation_patches_preserve_all_fields(tmp_path):
    """Regression for issue 01: true concurrent PATCH requests must never lose fields."""
    from concurrent.futures import ThreadPoolExecutor
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from fastapi.testclient import TestClient

    from app.database import Base, get_db
    from app.main import app
    from app.models import seed_default_legend_categories

    settings.data_dir = tmp_path
    settings.epubs_dir.mkdir(parents=True, exist_ok=True)
    db_file = tmp_path / "conc.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False, "timeout": 30})
    Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    with LocalSession() as s:
        seed_default_legend_categories(s)

    def override_get_db():
        db = LocalSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as tc:
            res = tc.post(
                "/api/books/from-text",
                json={
                    "title": "Concurrency Book",
                    "generation_mode": "novel",
                    "auto_generate": False,
                    "text": "# Ch1\n\nNo owls flew past the impenetrable hedge.\n",
                    "study_pack": {
                        "annotations": [
                            {
                                "category_key": "rhetoric",
                                "chapter_index": 0,
                                "paragraph_id": "c01-p001",
                                "exact": "No owls flew past the impenetrable hedge",
                                "short_gloss": "反讽",
                                "note": "orig",
                                "extra_data": {
                                    "appreciation": {
                                        "craft_tags": ["反差"],
                                        "plain_rewrite": "orig plain",
                                        "why_it_works": "orig why",
                                        "takeaway": "orig take",
                                    }
                                },
                            }
                        ]
                    },
                },
            )
            book_id = res.json()["book"]["id"]
            ann_id = tc.get(f"/api/books/{book_id}/study-pack").json()["annotations"][0]["id"]

            def send_patch(payload):
                r = tc.patch(f"/api/annotations/{ann_id}", json=payload)
                assert r.status_code == 200
                return r.json()

            # 12 rounds: why_it_works + takeaway + my_examples in parallel
            for i in range(12):
                why_val = f"why-{i}"
                take_val = f"take-{i}"
                ex_val = [f"ex-{i}"]
                with ThreadPoolExecutor(max_workers=3) as pool:
                    futs = [
                        pool.submit(send_patch, {"extra_data": {"appreciation": {"why_it_works": why_val}}}),
                        pool.submit(send_patch, {"extra_data": {"appreciation": {"takeaway": take_val}}}),
                        pool.submit(send_patch, {"extra_data": {"my_examples": ex_val}}),
                    ]
                    for f in futs:
                        f.result()
                latest = tc.get(f"/api/books/{book_id}/study-pack").json()["annotations"][0]
                assert latest["extra_data"]["appreciation"]["why_it_works"] == why_val
                assert latest["extra_data"]["appreciation"]["takeaway"] == take_val
                assert latest["extra_data"]["my_examples"] == ex_val

            # 10 rounds: why_it_works + my_examples + auto-enrichment phonetic in parallel
            for i in range(10):
                why_val = f"why-ae-{i}"
                ex_val = [f"ex-ae-{i}"]
                with ThreadPoolExecutor(max_workers=3) as pool:
                    futs = [
                        pool.submit(send_patch, {"extra_data": {"appreciation": {"why_it_works": why_val}}}),
                        pool.submit(send_patch, {"extra_data": {"my_examples": ex_val}}),
                        pool.submit(
                            send_patch,
                            {"is_auto_enrichment": True, "extra_data": {"phonetic": "/aʊl/"}},
                        ),
                    ]
                    for f in futs:
                        f.result()
                latest = tc.get(f"/api/books/{book_id}/study-pack").json()["annotations"][0]
                assert latest["state"] == "edited"
                assert latest["extra_data"]["appreciation"]["why_it_works"] == why_val
                assert latest["extra_data"]["my_examples"] == ex_val
                assert latest["extra_data"]["phonetic"] == "/aʊl/"
    finally:
        app.dependency_overrides.clear()


def test_optimistic_concurrency_tight_window(client):
    """Regression for issue 06 backend: stale timestamp even 20ms older must return 409."""
    from datetime import datetime, timedelta

    res = client.post(
        "/api/books/from-text",
        json={"title": "Tight OCC", "generation_mode": "article", "auto_generate": False, "text": "# C1\n\nWord here."},
    )
    book_id = res.json()["book"]["id"]
    ann = client.post(
        f"/api/books/{book_id}/annotations",
        json={"category_key": "vocab", "exact": "Word", "short_gloss": "词"},
    ).json()
    aid = ann["id"]
    ts = datetime.fromisoformat(ann["updated_at"].replace("Z", "+00:00"))
    stale_20ms = (ts - timedelta(milliseconds=20)).isoformat()

    r409 = client.patch(
        f"/api/annotations/{aid}",
        json={"short_gloss": "过期编辑", "expected_updated_at": stale_20ms},
    )
    assert r409.status_code == 409
    assert r409.json()["detail"] == "conflict"


def test_backup_restore_to_new_book_then_curated_pack_merge_protects_edits(client):
    """Regression for issue 04: personal backup restored onto a fresh copy must stay protected."""
    text = "# Ch1\n\nHe never noticed the peculiar owls perched on the wall.\n"
    raw_pack = {
        "annotations": [
            {
                "category_key": "rhetoric",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "peculiar owls",
                "short_gloss": "怪异的猫头鹰",
                "note": "原始笔记",
                "extra_data": {
                    "appreciation": {
                        "craft_tags": ["伏笔"],
                        "plain_rewrite": "strange birds",
                        "why_it_works": "原始拆解",
                        "takeaway": "原始笔法",
                    }
                },
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "perched",
                "short_gloss": "栖息",
                "note": "",
            },
        ]
    }
    b1 = client.post(
        "/api/books/from-text",
        json={"title": "Original", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    anns1 = client.get(f"/api/books/{b1}/study-pack").json()["annotations"]
    app_ann = next(a for a in anns1 if a["category_key"] == "rhetoric")
    vocab_ann = next(a for a in anns1 if a["exact"] == "perched")

    # Edit appreciation + delete vocab item on original book
    client.patch(
        f"/api/annotations/{app_ann['id']}",
        json={"extra_data": {"appreciation": {"why_it_works": "我的拆解"}}},
    )
    client.delete(f"/api/annotations/{vocab_ann['id']}")

    exported = client.get(f"/api/books/{b1}/export.ann.json").json()
    assert exported["export_kind"] == "personal_backup"
    assert len(exported["deleted_annotations"]) == 1

    # Restore backup onto a brand new book copy with identical text
    b2 = client.post(
        "/api/books/from-text",
        json={"title": "Restored Copy", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    r_restore = client.post(f"/api/books/{b2}/import.ann.json", json=exported)
    assert r_restore.status_code == 200

    anns2 = client.get(f"/api/books/{b2}/study-pack").json()["annotations"]
    assert len(anns2) == 1  # deleted tombstone respected
    restored_app = anns2[0]
    assert restored_app["state"] == "edited"
    assert restored_app["extra_data"]["appreciation"]["why_it_works"] == "我的拆解"

    # Now re-import original curated pack: user's edit & deletion MUST survive
    r_reimp = client.post(f"/api/books/{b2}/import.ann.json?import_mode=pack_update", json=raw_pack)
    assert r_reimp.status_code == 200
    assert r_reimp.json()["preserved_annotations"] == 2

    anns2_after = client.get(f"/api/books/{b2}/study-pack").json()["annotations"]
    assert len(anns2_after) == 1
    after_app = anns2_after[0]
    assert after_app["extra_data"]["appreciation"]["why_it_works"] == "我的拆解"
    preset = client.get(f"/api/annotations/{after_app['id']}/preset").json()
    assert preset["preset"]["appreciation"]["why_it_works"] == "原始拆解"
    assert preset["latest_preset"]["appreciation"]["why_it_works"] == "原始拆解"


def test_hold_with_multiword_phrase_and_mymemory_guard(client):
    """Regression for issue 05: multi-word selection matches enclosing idiom & skips MT when EN exists."""
    clear_memory_dict_cache()
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "Phrase Context Book",
            "generation_mode": "novel",
            "auto_generate": False,
            "text": "# Ch1\n\nHe sold drills for digging and army drills for training. They didn\u2019t hold with nonsense.\n",
            "study_pack": {
                "annotations": [
                    {
                        "category_key": "nuance",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "drills",
                        "prefix": "He sold ",
                        "suffix": " for digging",
                        "short_gloss": "钻具",
                        "note": "工具",
                    },
                    {
                        "category_key": "nuance",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "drills",
                        "prefix": "army ",
                        "suffix": " for training",
                        "short_gloss": "操练",
                        "note": "训练",
                    },
                    {
                        "category_key": "idiom",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "didn\u2019t hold with",
                        "short_gloss": "不赞同",
                        "note": "否定语境常用",
                    },
                ]
            },
        },
    )
    book_id = res.json()["book"]["id"]

    # Verify both drills entries are stored separately (disambiguated by anchor prefix/suffix/context)
    anns_check = client.get(f"/api/books/{book_id}/study-pack").json()["annotations"]
    assert len(anns_check) == 3

    from app.services.dictionary_service import find_context_match_in_db
    from app.database import get_db
    from uuid import UUID as _UUID

    db_gen = client.app.dependency_overrides[get_db]()
    db = next(db_gen)

    sm1, _ = find_context_match_in_db(
        db, term="drills", book_id=_UUID(book_id), chapter_index=0, paragraph_id="c01-p001",
        prefix="He sold ", suffix=" for digging",
    )
    sm2, _ = find_context_match_in_db(
        db, term="drills", book_id=_UUID(book_id), chapter_index=0, paragraph_id="c01-p001",
        prefix="army ", suffix=" for training",
    )
    assert sm1["short_gloss"] == "钻具"
    assert sm2["short_gloss"] == "操练"

    mm_mock = AsyncMock(return_value=([{"pos": "", "gloss": "持有", "sense_en": "", "source": "MyMemory", "is_machine_translation": True}], "ok"))
    with patch(
        "app.services.dictionary_service._fetch_wiktionary",
        new=AsyncMock(
            return_value=(
                {"meanings": [{"partOfSpeech": "verb", "definitions": [{"definition": "to agree with", "example": ""}]}]},
                "ok",
            )
        ),
    ), patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=([], "no_result"))), patch(
        "app.services.dictionary_service._fetch_mymemory", new=mm_mock
    ), patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, "no_result"))):
        r_hw = client.post(
            "/api/dictionary/lookup",
            json={"term": "hold with", "book_id": book_id, "chapter_index": 0, "paragraph_id": "c01-p001"},
        ).json()
        assert r_hw["enclosing_phrase"]["exact"] == "didn\u2019t hold with"
        assert r_hw["enclosing_phrase"]["short_gloss"] == "不赞同"
        # Multi-word phrase with English meaning MUST NOT call MyMemory literal MT
        assert mm_mock.await_count == 0
        assert not any(g["gloss"] == "持有" for g in r_hw["zh_glosses"])

        # Same-paragraph disambiguation by prefix/suffix over HTTP
        r_d1 = client.post(
            "/api/dictionary/lookup",
            json={
                "term": "drills",
                "book_id": book_id,
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "prefix": "He sold ",
                "suffix": " for digging",
            },
        ).json()
        assert r_d1["sentence_match"]["short_gloss"] == "钻具"

        r_d2 = client.post(
            "/api/dictionary/lookup",
            json={
                "term": "drills",
                "book_id": book_id,
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "prefix": "army ",
                "suffix": " for training",
            },
        ).json()
        assert r_d2["sentence_match"]["short_gloss"] == "操练"


def test_word_family_legacy_array_and_dict_lookup_no_500(client):
    """Regression for issue 09: array-format word_family must never trigger HTTP 500."""
    clear_memory_dict_cache()
    res = client.post(
        "/api/books/from-text",
        json={
            "title": "WF Book",
            "generation_mode": "novel",
            "auto_generate": False,
            "text": "# Ch1\n\nThe impenetrable forest stood still.\n",
            "study_pack": {
                "annotations": [
                    {
                        "category_key": "vocab",
                        "chapter_index": 0,
                        "paragraph_id": "c01-p001",
                        "exact": "impenetrable",
                        "short_gloss": "密不透风的",
                        "note": "",
                        "extra_data": {
                            "word_family": [
                                {"term": "penetrate", "pos": "v.", "gloss_zh": "穿透", "relation": "derivative"},
                                {"term": "dense", "pos": "adj.", "gloss_zh": "浓密的", "relation": "synonym"},
                                {"term": "penetration", "pos": "n.", "gloss_zh": "渗透", "relation": "related"},
                            ]
                        },
                    }
                ]
            },
        },
    )
    book_id = res.json()["book"]["id"]
    ann_id = client.get(f"/api/books/{book_id}/study-pack").json()["annotations"][0]["id"]
    with patch("app.services.dictionary_service._fetch_wiktionary", new=AsyncMock(return_value=({}, "no_result"))), \
         patch("app.services.dictionary_service._fetch_zh_wiktionary", new=AsyncMock(return_value=([], "no_result"))), \
         patch("app.services.dictionary_service._fetch_mymemory", new=AsyncMock(return_value=([], "no_result"))), \
         patch("app.services.dictionary_service._fetch_free_dictionary", new=AsyncMock(return_value=({}, "no_result"))):
        r = client.post(
            "/api/dictionary/lookup",
            json={"term": "impenetrable", "annotation_id": ann_id, "modules": ["zh", "en", "word_family"]},
        )
        assert r.status_code == 200
        wf = r.json()["word_family"]
        assert wf["status"] == "ok"
        assert wf["derivatives"][0]["term"] == "penetrate"
        assert wf["synonyms"][0]["term"] == "dense"
        assert wf["related"][0]["term"] == "penetration"


def test_reader_meta_etag_invalidates_on_pref_progress_and_legend_change(client):
    """Regression for issue 10: reader/meta ETag must change on pref, progress, and legend edits."""
    res = client.post(
        "/api/books/from-text",
        json={"title": "ETag Book", "generation_mode": "novel", "auto_generate": False, "text": "# C1\n\nHello world."},
    )
    book_id = res.json()["book"]["id"]

    r0 = client.get(f"/api/books/{book_id}/reader/meta")
    etag0 = r0.headers["etag"]
    assert client.get(f"/api/books/{book_id}/reader/meta", headers={"If-None-Match": etag0}).status_code == 304

    # 1. Change reading mode preference
    client.patch(f"/api/books/{book_id}", json={"preferences": {"mode": "plain"}})
    r1 = client.get(f"/api/books/{book_id}/reader/meta", headers={"If-None-Match": etag0})
    assert r1.status_code == 200
    assert r1.json()["book"]["preferences"]["mode"] == "plain"
    etag1 = r1.headers["etag"]
    assert etag1 != etag0

    # 2. Change reading progress
    client.patch(f"/api/books/{book_id}", json={"reading_progress": {"fraction": 0.42, "chapter_index": 0}})
    r2 = client.get(f"/api/books/{book_id}/reader/meta", headers={"If-None-Match": etag1})
    assert r2.status_code == 200
    etag2 = r2.headers["etag"]
    assert etag2 != etag1

    # 3. Toggle legend visibility
    client.patch(f"/api/books/{book_id}/legend/vocab", json={"visible": False})
    r3 = client.get(f"/api/books/{book_id}/reader/meta", headers={"If-None-Match": etag2})
    assert r3.status_code == 200
    assert r3.headers["etag"] != etag2


def test_native_epub_with_image_cover_section_mapping(client):
    """Regression for issue 08: native EPUB with image-only cover must map spine 1 -> chapter 0."""
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("mimetype", b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        zf.writestr(
            "OEBPS/content.opf",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">'
            '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
            '<dc:identifier id="uid">urn:uuid:1234</dc:identifier>'
            '<dc:title>Cover EPUB</dc:title><dc:language>en</dc:language></metadata>'
            '<manifest>'
            '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
            '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="img" href="cover.png" media-type="image/png"/>'
            '</manifest>'
            '<spine><itemref idref="cover"/><itemref idref="ch1"/></spine></package>',
        )
        zf.writestr(
            "OEBPS/nav.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
            '<head><title>TOC</title></head><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Ch 1</a></li></ol></nav></body></html>',
        )
        zf.writestr(
            "OEBPS/cover.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title></head>'
            '<body><div><img src="cover.png" alt="Cover"/></div></body></html>',
        )
        zf.writestr(
            "OEBPS/ch1.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Ch 1</title></head>'
            '<body><h1>Chapter 1</h1><p>Mr. Dursley made drills in the morning.</p></body></html>',
        )
        zf.writestr("OEBPS/cover.png", b"\x89PNG\r\n\x1a\n")

    up = client.post(
        "/api/books/upload",
        files={"file": ("cover_test.epub", buf.getvalue(), "application/epub+zip")},
        data={"generation_mode": "novel", "auto_generate": "false"},
    )
    assert up.status_code == 200
    book_id = up.json()["book"]["id"]

    meta = client.get(f"/api/books/{book_id}/reader/meta").json()
    assert meta["chapter_count"] == 1
    assert meta["spine_to_chapter"] == {"1": 0}
    assert meta["chapter_to_spine"] == {"0": 1}

    # Add annotation at logical chapter 0 and confirm chapters/0 returns it
    client.post(
        f"/api/books/{book_id}/annotations",
        json={"category_key": "vocab", "chapter_index": 0, "paragraph_id": "c01-p002", "exact": "drills", "short_gloss": "钻具"},
    )
    ch0 = client.get(f"/api/books/{book_id}/study-pack/chapters/0").json()
    assert len(ch0["annotations"]) == 1
    assert ch0["annotations"][0]["exact"] == "drills"


def test_backup_restore_merges_learning_state_onto_existing_preset(client):
    """Regression for recheck issue 02: learning fields MUST restore onto existing untouched preset words."""
    text = "# Ch1\n\nHe sold drills for digging in the garden.\n"
    raw_pack = {
        "annotations": [
            {
                "category_key": "nuance",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "drills",
                "prefix": "He sold ",
                "suffix": " for digging",
                "short_gloss": "钻具",
                "note": "工具",
            }
        ]
    }
    b_src = client.post(
        "/api/books/from-text",
        json={"title": "Learn Src", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    ann_src = client.get(f"/api/books/{b_src}/study-pack").json()["annotations"][0]
    aid = ann_src["id"]

    # Star (adds to personal review) and perform one SRS review (mastery=2, review_count=1, next_review_at set)
    client.patch(f"/api/annotations/{aid}", json={"starred": True, "in_personal_review": True})
    rev_res = client.post(f"/api/srs/review/{aid}", json={"rating": 3})
    assert rev_res.status_code == 200
    after_src = client.get(f"/api/books/{b_src}/study-pack").json()["annotations"][0]
    assert after_src["starred"] is True
    assert after_src["in_personal_review"] is True
    assert after_src["review_count"] == 1
    assert after_src["mastery_level"] >= 1
    assert after_src["next_review_at"] is not None

    backup = client.get(f"/api/books/{b_src}/export.ann.json").json()

    # 1. Restore onto copy WITH same preset using import_mode=auto
    b_auto = client.post(
        "/api/books/from-text",
        json={"title": "Auto Target", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    r_auto = client.post(f"/api/books/{b_auto}/import.ann.json?import_mode=auto", json=backup)
    assert r_auto.status_code == 200
    got_auto = client.get(f"/api/books/{b_auto}/study-pack").json()["annotations"][0]
    assert got_auto["starred"] is True
    assert got_auto["in_personal_review"] is True
    assert got_auto["review_count"] == 1
    assert got_auto["mastery_level"] == after_src["mastery_level"]
    assert got_auto["next_review_at"] is not None

    # 2. Restore onto copy WITH same preset using import_mode=restore_backup
    b_rest = client.post(
        "/api/books/from-text",
        json={"title": "Restore Target", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    r_rest = client.post(f"/api/books/{b_rest}/import.ann.json?import_mode=restore_backup", json=backup)
    assert r_rest.status_code == 200
    got_rest = client.get(f"/api/books/{b_rest}/study-pack").json()["annotations"][0]
    assert got_rest["starred"] is True
    assert got_rest["in_personal_review"] is True
    assert got_rest["review_count"] == 1
    assert got_rest["mastery_level"] == after_src["mastery_level"]
    assert got_rest["next_review_at"] is not None

    # 3. pack_update MUST NOT alter learning fields
    b_upd = client.post(
        "/api/books/from-text",
        json={"title": "Pack Update Target", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    r_upd = client.post(f"/api/books/{b_upd}/import.ann.json?import_mode=pack_update", json=backup)
    assert r_upd.status_code == 200
    got_upd = client.get(f"/api/books/{b_upd}/study-pack").json()["annotations"][0]
    assert got_upd["starred"] is False
    assert got_upd["in_personal_review"] is False
    assert got_upd["review_count"] == 0
    assert got_upd["mastery_level"] == 0


def test_backup_old_tombstone_does_not_hide_local_edit(client):
    """Regression for recheck issue 02: old deleted tombstone MUST NOT hide locally edited annotation."""
    text = "# Ch1\n\nHe sold drills for digging in the garden.\n"
    raw_pack = {
        "annotations": [
            {
                "category_key": "nuance",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "drills",
                "prefix": "He sold ",
                "suffix": " for digging",
                "short_gloss": "钻具",
                "note": "原始说明",
            }
        ]
    }
    # Book A deletes the preset annotation and exports backup containing a tombstone
    b_a = client.post(
        "/api/books/from-text",
        json={"title": "Deleted Backup", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    a_ann_id = client.get(f"/api/books/{b_a}/study-pack").json()["annotations"][0]["id"]
    client.delete(f"/api/annotations/{a_ann_id}")
    old_backup = client.get(f"/api/books/{b_a}/export.ann.json").json()
    assert len(old_backup["deleted_annotations"]) == 1

    # Book B edits the same annotation with new personal notes
    b_b = client.post(
        "/api/books/from-text",
        json={"title": "Edited Local", "generation_mode": "novel", "auto_generate": False, "text": text, "study_pack": raw_pack},
    ).json()["book"]["id"]
    b_ann_id = client.get(f"/api/books/{b_b}/study-pack").json()["annotations"][0]["id"]
    client.patch(f"/api/annotations/{b_ann_id}", json={"note": "我刚写的新笔记"})

    # Importing old backup onto Book B MUST keep the edited annotation visible
    r_imp = client.post(f"/api/books/{b_b}/import.ann.json", json=old_backup)
    assert r_imp.status_code == 200
    visible_anns = client.get(f"/api/books/{b_b}/study-pack").json()["annotations"]
    assert len(visible_anns) == 1
    assert visible_anns[0]["state"] == "edited"
    assert visible_anns[0]["note"] == "我刚写的新笔记"


def test_duplicate_same_term_same_paragraph_roundtrip_export_import(client):
    """Regression for recheck issue 04: two same-category 'drills' in same paragraph survive export+import."""
    text = "# Ch1\n\nHe sold drills for digging. The army used drills for training.\n"
    b1 = client.post(
        "/api/books/from-text",
        json={"title": "Dup Src", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]

    r1 = client.post(
        f"/api/books/{b1}/annotations",
        json={
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "drills",
            "prefix": "He sold ",
            "suffix": " for digging.",
            "context_sentence": "He sold drills for digging.",
            "short_gloss": "钻具",
        },
    )
    r2 = client.post(
        f"/api/books/{b1}/annotations",
        json={
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "drills",
            "prefix": "The army used ",
            "suffix": " for training.",
            "context_sentence": "The army used drills for training.",
            "short_gloss": "操练",
        },
    )
    assert r1.status_code == 200 and r2.status_code == 200

    backup = client.get(f"/api/books/{b1}/export.ann.json").json()
    assert {a["short_gloss"] for a in backup["annotations"]} == {"钻具", "操练"}

    b2 = client.post(
        "/api/books/from-text",
        json={"title": "Dup Copy", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    client.post(f"/api/books/{b2}/import.ann.json", json=backup)
    got = client.get(f"/api/books/{b2}/study-pack").json()["annotations"]
    assert len(got) == 2
    assert {a["short_gloss"] for a in got} == {"钻具", "操练"}

    # Re-importing the same backup is idempotent (still exactly 2)
    client.post(f"/api/books/{b2}/import.ann.json", json=backup)
    got_again = client.get(f"/api/books/{b2}/study-pack").json()["annotations"]
    assert len(got_again) == 2
    assert {a["short_gloss"] for a in got_again} == {"钻具", "操练"}


def test_backup_restore_notes_and_links_survive_pack_update(client):
    """Regression for round 3 issue 2: edited Link, ParagraphNote, and BookNote survive restore + pack update."""
    text = "# Chapter 1\n\nAlice smiled at Bob in the quiet garden.\n"
    curated_pack = {
        "annotations": [],
        "links": [
            {
                "link_type": "coreference",
                "label": "Alice -> Bob",
                "from_chapter": 0,
                "from_pid": "c01-p001",
                "from_exact": "Alice",
                "to_chapter": 0,
                "to_pid": "c01-p001",
                "to_exact": "Bob",
                "note": "原连线注释",
            }
        ],
        "paragraph_notes": [
            {
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "summary_zh": "原段落摘要",
                "note": "原段落笔记",
                "tags": ["orig"],
            }
        ],
        "book_notes": [
            {
                "scope": "chapter",
                "chapter_index": 0,
                "title": "预制章笔记",
                "note_type": "summary",
                "content": "原章总结",
            }
        ],
    }

    # Source book with curated pack + personal edits to all 3 layers
    b_src = client.post(
        "/api/books/from-text",
        json={"title": "Notes Src", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    assert client.post(f"/api/books/{b_src}/import.ann.json?import_mode=pack_update", json=curated_pack).status_code == 200
    src_pack = client.get(f"/api/books/{b_src}/study-pack").json()
    lnk_id = src_pack["links"][0]["id"]
    pn_id = src_pack["paragraph_notes"][0]["id"]
    bn_id = src_pack["book_notes"][0]["id"]
    assert src_pack["book_notes"][0]["origin"] == "external"
    assert src_pack["book_notes"][0]["state"] == "active"

    assert client.patch(f"/api/links/{lnk_id}", json={"note": "个人连线注释"}).status_code == 200
    assert client.patch(f"/api/paragraph-notes/{pn_id}", json={"note": "个人段落笔记"}).status_code == 200
    r_bn_patch = client.patch(f"/api/book-notes/{bn_id}", json={"content": "个人章总结"})
    assert r_bn_patch.status_code == 200
    assert r_bn_patch.json()["state"] == "edited"

    backup = client.get(f"/api/books/{b_src}/export.ann.json").json()
    assert backup["links"][0]["note"] == "个人连线注释"
    assert backup["links"][0]["state"] == "edited"
    assert backup["paragraph_notes"][0]["note"] == "个人段落笔记"
    assert backup["paragraph_notes"][0]["state"] == "edited"
    assert backup["book_notes"][0]["content"] == "个人章总结"
    assert backup["book_notes"][0]["state"] == "edited"

    # Target 1: blank copy -> restore backup -> re-import curated pack
    b_blank = client.post(
        "/api/books/from-text",
        json={"title": "Notes Blank", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    assert client.post(f"/api/books/{b_blank}/import.ann.json", json=backup).status_code == 200
    assert client.post(f"/api/books/{b_blank}/import.ann.json?import_mode=pack_update", json=curated_pack).status_code == 200
    blank_pack = client.get(f"/api/books/{b_blank}/study-pack").json()
    assert blank_pack["links"][0]["note"] == "个人连线注释"
    assert blank_pack["links"][0]["state"] == "edited"
    assert blank_pack["paragraph_notes"][0]["note"] == "个人段落笔记"
    assert blank_pack["paragraph_notes"][0]["state"] == "edited"
    assert blank_pack["book_notes"][0]["content"] == "个人章总结"
    assert blank_pack["book_notes"][0]["state"] == "edited"

    # Target 2: copy ALREADY containing curated pack -> restore backup -> re-import curated pack (pack_update & auto)
    b_curated = client.post(
        "/api/books/from-text",
        json={"title": "Notes Curated", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    assert client.post(f"/api/books/{b_curated}/import.ann.json?import_mode=pack_update", json=curated_pack).status_code == 200

    assert client.post(f"/api/books/{b_curated}/import.ann.json", json=backup).status_code == 200
    after_restore = client.get(f"/api/books/{b_curated}/study-pack").json()
    assert after_restore["links"][0]["note"] == "个人连线注释"
    assert after_restore["links"][0]["state"] == "edited"
    assert after_restore["paragraph_notes"][0]["note"] == "个人段落笔记"
    assert after_restore["paragraph_notes"][0]["state"] == "edited"
    assert after_restore["book_notes"][0]["content"] == "个人章总结"
    assert after_restore["book_notes"][0]["state"] == "edited"

    assert client.post(f"/api/books/{b_curated}/import.ann.json?import_mode=pack_update", json=curated_pack).status_code == 200
    assert client.post(f"/api/books/{b_curated}/import.ann.json?import_mode=auto", json=curated_pack).status_code == 200
    after_update = client.get(f"/api/books/{b_curated}/study-pack").json()
    assert after_update["links"][0]["note"] == "个人连线注释"
    assert after_update["links"][0]["state"] == "edited"
    assert after_update["paragraph_notes"][0]["note"] == "个人段落笔记"
    assert after_update["paragraph_notes"][0]["state"] == "edited"
    assert after_update["book_notes"][0]["content"] == "个人章总结"
    assert after_update["book_notes"][0]["state"] == "edited"

    # Distinct same-title personal BookNote is preserved alongside target's different personal note
    b_dup_note = client.post(
        "/api/books/from-text",
        json={"title": "Notes Same Title", "generation_mode": "novel", "auto_generate": False, "text": text},
    ).json()["book"]["id"]
    assert client.post(
        f"/api/books/{b_dup_note}/notes",
        json={
            "scope": "chapter",
            "chapter_index": 0,
            "title": "同名个人笔记",
            "note_type": "summary",
            "content": "目标书里的个人内容",
        },
    ).status_code == 200
    incoming_backup = {
        "format": "english-annotated-reading.ann.v2",
        "export_kind": "personal_backup",
        "book_notes": [
            {
                "scope": "chapter",
                "chapter_index": 0,
                "title": "同名个人笔记",
                "note_type": "summary",
                "content": "备份里的另一份个人内容",
                "origin": "user",
                "state": "active",
            }
        ],
    }
    assert client.post(f"/api/books/{b_dup_note}/import.ann.json", json=incoming_backup).status_code == 200
    bnotes = client.get(f"/api/books/{b_dup_note}/notes").json()
    contents = {bn["content"] for bn in bnotes}
    assert contents == {"目标书里的个人内容", "备份里的另一份个人内容"}
