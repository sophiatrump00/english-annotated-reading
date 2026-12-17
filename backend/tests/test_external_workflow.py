from __future__ import annotations

import json


SAMPLE_NOVEL_TEXT = (
    "The Salt Marsh\n"
    "by Clara Vance\n\n"
    "Chapter 1: Low Tide\n\n"
    "The lantern flickered against the damp stone wall. Mara watched the tide creep across the reeds.\n\n"
    "She knew the harbour master had \u201cgreen-sealed\u201d orders tucked inside his coat, though he feigned indifference.\n\n"
    "Chapter 2: The Signal\n\n"
    "By dawn, the fog lifted cleanly over the breakwater.\n"
)


def test_upload_with_auto_generate_false_creates_clean_book(client):
    resp = client.post(
        "/api/books/upload",
        files={"file": ("salt_marsh.txt", SAMPLE_NOVEL_TEXT.encode("utf-8"), "text/plain")},
        data={"generation_mode": "novel", "auto_generate": "false"},
    )
    assert resp.status_code == 200
    data = resp.json()
    book_id = data["book"]["id"]
    assert data["book"]["annotation_count"] == 0
    assert data["generation"] == {}

    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    assert sp["annotations"] == []
    assert sp["links"] == []


def test_upload_with_ann_file_verifies_anchors_and_populates_context(client):
    ann_payload = {
        "format": "english-annotated-reading.ann.v2",
        "annotations": [
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "",  # missing pid -> auto-resolved
                "exact": "flickered",
                "short_gloss": "闪烁；摇曳",
                "note": "描写灯火在潮湿石墙边微弱晃动。",
            },
            {
                "category_key": "nuance",
                "chapter_index": 0,
                "paragraph_id": "c01-p002",
                "exact": '"green-sealed" orders',  # straight quotes vs curly quotes in text
                "short_gloss": "绿蜡封缄的密令",
                "note": "注意引号容错与上下文回填。",
            },
            {
                "category_key": "vocab",
                "chapter_index": 1,
                "paragraph_id": "c02-p001",
                "exact": "breakwater",
                "short_gloss": "防波堤",
                "note": "海岸工程词汇。",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "phantom nonexistent phrase",
                "short_gloss": "幻觉词条",
                "note": "应被校验器过滤。",
            },
        ],
        "links": [
            {
                "link_type": "coreference",
                "label": "She -> Mara",
                "from_chapter": 0,
                "from_pid": "c01-p001",
                "from_exact": "Mara",
                "to_chapter": 0,
                "to_pid": "c01-p002",
                "to_exact": "She",
            }
        ],
        "entities": [
            {
                "name": "Mara",
                "entity_type": "Character",
                "summary": "守望潮汐的主角。",
                "first_paragraph_id": "c01-p001",
            }
        ],
    }

    resp = client.post(
        "/api/books/upload",
        files={
            "file": ("salt_marsh.txt", SAMPLE_NOVEL_TEXT.encode("utf-8"), "text/plain"),
            "ann_file": ("salt_marsh.ann.json", json.dumps(ann_payload).encode("utf-8"), "application/json"),
        },
        data={"generation_mode": "novel", "auto_generate": "false"},
    )
    assert resp.status_code == 200
    body = resp.json()
    book_id = body["book"]["id"]
    gen = body["generation"]

    assert gen["inserted_annotations"] == 3
    assert gen["inserted_links"] == 1
    assert gen["inserted_entities"] == 1

    ver = gen["verification"]
    assert ver["total_raw"] == 5  # 4 anns + 1 link
    assert ver["verified_count"] == 4
    assert ver["dropped_count"] == 1
    assert ver["corrected_count"] >= 2  # missing pid + straight quotes
    assert ver["pass_rate"] == 0.8
    assert len(ver["dropped_items"]) == 1
    assert ver["dropped_items"][0]["exact"] == "phantom nonexistent phrase"
    assert ver["per_chapter_counts"] == {"0": 2, "1": 1}

    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    flickered = next(a for a in sp["annotations"] if a["exact"] == "flickered")
    assert flickered["paragraph_id"] == "c01-p001"
    assert flickered["context_sentence"] == "The lantern flickered against the damp stone wall."
    sealed = next(a for a in sp["annotations"] if "orders" in a["exact"])
    assert sealed["exact"] == "\u201cgreen-sealed\u201d orders"


def test_import_ann_json_verifies_and_calibration_and_lexicon_work(client):
    # 1. Create clean book without auto-generation
    up = client.post(
        "/api/books/upload",
        files={"file": ("salt_marsh.txt", SAMPLE_NOVEL_TEXT.encode("utf-8"), "text/plain")},
        data={"generation_mode": "novel", "auto_generate": "false"},
    )
    assert up.status_code == 200
    book_id = up.json()["book"]["id"]

    # 2. Merge external .ann.json (including 1 hallucinated entry)
    ext_pack = {
        "annotations": [
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p002",
                "exact": "feigned indifference",
                "short_gloss": "假装漠不关心",
                "note": "feign 表示佯装。",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "damp",
                "short_gloss": "潮湿的",
                "note": "基础词，稍后由用户删除。",
            },
            {
                "category_key": "vocab",
                "chapter_index": 1,
                "paragraph_id": "c02-p001",
                "exact": "breakwater",
                "short_gloss": "防波堤",
                "note": "第 2 章词汇。",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "nonexistent ghost words",
                "short_gloss": "不存在",
                "note": "应被丢弃。",
            },
        ],
        "links": [],
        "entities": [],
    }
    imp = client.post(f"/api/books/{book_id}/import.ann.json", json=ext_pack)
    assert imp.status_code == 200
    imp_data = imp.json()
    assert imp_data["inserted_annotations"] == 3
    assert imp_data["verification"]["dropped_count"] == 1

    # 3. User reviews chapter 0: edits 1, deletes 1, adds 1 custom; marks ch1 word as mastered
    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    ann_feigned = next(a for a in sp["annotations"] if a["exact"] == "feigned indifference")
    ann_damp = next(a for a in sp["annotations"] if a["exact"] == "damp")
    ann_breakwater = next(a for a in sp["annotations"] if a["exact"] == "breakwater")

    # Edit external annotation
    p_res = client.patch(
        f"/api/annotations/{ann_feigned['id']}",
        json={"short_gloss": "佯装毫不在意"},
    )
    assert p_res.status_code == 200
    assert p_res.json()["state"] == "edited"

    # Delete noisy external annotation
    d_res = client.delete(f"/api/annotations/{ann_damp['id']}")
    assert d_res.status_code == 200

    # Master ch1 word via SRS review (keeps state="active", sets mastery_level=3)
    m_res = client.post(
        f"/api/srs/review/{ann_breakwater['id']}",
        json={"rating": 4},
    )
    assert m_res.status_code == 200
    assert m_res.json()["mastery_level"] == 3

    # User adds missed expression in ch0
    c_res = client.post(
        f"/api/books/{book_id}/annotations",
        json={
            "category_key": "idiom",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "creep across",
            "short_gloss": "悄然漫过",
            "note": "写潮水悄悄上涨。",
            "context_sentence": "Mara watched the tide creep across the reeds.",
        },
    )
    assert c_res.status_code == 200

    # 4. Re-import same .ann.json -> preserves edit & deletion
    reimp = client.post(f"/api/books/{book_id}/import.ann.json", json=ext_pack)
    assert reimp.status_code == 200
    assert reimp.json()["preserved_annotations"] == 2  # edited + deleted

    # 5. Calibration report (full book & chapter 0)
    rep_full = client.get(f"/api/books/{book_id}/calibration-report").json()
    assert rep_full["summary"]["external_total"] == 3
    assert rep_full["summary"]["kept"] == 1
    assert rep_full["summary"]["edited"] == 1
    assert rep_full["summary"]["deleted"] == 1
    assert rep_full["summary"]["user_added"] == 1
    assert rep_full["summary"]["precision"] == round(2 / 3, 4)
    assert rep_full["summary"]["recall"] == round(2 / 3, 4)

    rep_ch0 = client.get(f"/api/books/{book_id}/calibration-report", params={"chapter_index": 0}).json()
    assert rep_ch0["chapter_index"] == 0
    assert rep_ch0["summary"]["external_total"] == 2
    assert rep_ch0["summary"]["kept"] == 0
    assert rep_ch0["summary"]["edited"] == 1
    assert rep_ch0["summary"]["deleted"] == 1
    assert rep_ch0["summary"]["user_added"] == 1
    assert rep_ch0["summary"]["precision"] == 0.5
    assert rep_ch0["summary"]["recall"] == 0.5
    assert [x["exact"] for x in rep_ch0["deleted_items"]] == ["damp"]
    assert [x["exact"] for x in rep_ch0["edited_items"]] == ["feigned indifference"]
    assert [x["exact"] for x in rep_ch0["user_added_items"]] == ["creep across"]

    # 6. Personal lexicon endpoint
    lex = client.get("/api/profile/lexicon").json()
    assert "breakwater" in lex["mastered_terms"]
    assert any(d["term"] == "damp" and d["count"] == 1 for d in lex["dismissed_terms"])
    assert lex["user_preferred_categories"].get("idiom") == 1


def test_appreciation_extra_data_persists_and_updates_on_reimport(client):
    up = client.post(
        "/api/books/upload",
        files={"file": ("salt_marsh.txt", SAMPLE_NOVEL_TEXT.encode("utf-8"), "text/plain")},
        data={"generation_mode": "novel", "auto_generate": "false"},
    )
    assert up.status_code == 200
    book_id = up.json()["book"]["id"]

    payload_v1 = {
        "annotations": [
            {
                "category_key": "rhetoric",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "Mara watched the tide creep across the reeds.",
                "short_gloss": "拟人动词：潮水悄然蔓延",
                "note": "Initial note",
                "tags": ["佳句赏析"],
                "extra_data": {
                    "appreciation": {
                        "craft_tags": ["拟人动词"],
                        "plain_rewrite": "Mara saw the tide come in.",
                        "why_it_works": "creep 写出潮水如生物般潜行。",
                        "takeaway": "用细微动作动词替代 came in。",
                    }
                },
            }
        ],
        "links": [],
        "entities": [],
    }
    res1 = client.post(f"/api/books/{book_id}/import.ann.json", json=payload_v1)
    assert res1.status_code == 200
    assert res1.json()["inserted_annotations"] == 1

    # Simulate updated appreciation fields re-imported onto untouched external record
    payload_v2 = {
        "annotations": [
            {
                "category_key": "rhetoric",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "Mara watched the tide creep across the reeds.",
                "short_gloss": "拟人动词：潮水悄然漫过芦苇",
                "note": "Updated note",
                "tags": ["佳句赏析", "环境伏笔"],
                "extra_data": {
                    "appreciation": {
                        "craft_tags": ["拟人动词", "氛围营造"],
                        "plain_rewrite": "Mara saw the tide slowly cover the reeds.",
                        "why_it_works": "creep 把无声涨潮写成有意识的悄然逼近。",
                        "takeaway": "用拟人微动作营造静谧压迫感。",
                    }
                },
            }
        ],
        "links": [],
        "entities": [],
    }
    res2 = client.post(f"/api/books/{book_id}/import.ann.json", json=payload_v2)
    assert res2.status_code == 200
    assert res2.json()["updated_annotations"] == 1

    sp = client.get(f"/api/books/{book_id}/study-pack").json()
    ann = sp["annotations"][0]
    assert ann["tags"] == ["佳句赏析", "环境伏笔"]
    assert ann["extra_data"]["appreciation"]["craft_tags"] == ["拟人动词", "氛围营造"]
    assert "静谧压迫感" in ann["extra_data"]["appreciation"]["takeaway"]
