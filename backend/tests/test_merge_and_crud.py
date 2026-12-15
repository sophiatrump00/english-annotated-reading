from __future__ import annotations

from sqlalchemy import select

from app.models import Annotation, Book, Link
from app.services.merge_service import export_book_study_pack, smart_merge_study_pack


def test_smart_merge_preserves_user_edits_creations_and_deletions(db_session):
    book = Book(
        title="Merge Test Book",
        author="Tester",
        source_type="txt",
        generation_mode="article",
        epub_path="/tmp/dummy.epub",
    )
    db_session.add(book)
    db_session.commit()

    # Initial external import
    initial_payload = {
        "annotations": [
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "resilient",
                "short_gloss": "初始释义",
                "note": "Initial note",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "ephemeral",
                "short_gloss": "短暂的",
                "note": "To be deleted by user",
            },
        ],
        "links": [
            {
                "link_type": "coreference",
                "label": "It -> city",
                "from_chapter": 0,
                "from_pid": "c01-p001",
                "from_exact": "city",
                "to_chapter": 0,
                "to_pid": "c01-p002",
                "to_exact": "It",
            }
        ],
        "entities": [],
    }
    stats1 = smart_merge_study_pack(db_session, book.id, initial_payload)
    assert stats1["inserted_annotations"] == 2
    assert stats1["inserted_links"] == 1

    # User edits one annotation, deletes the second, and creates a custom annotation
    anns = list(db_session.scalars(select(Annotation).where(Annotation.book_id == book.id)).all())
    ann_resilient = next(a for a in anns if a.exact == "resilient")
    ann_ephemeral = next(a for a in anns if a.exact == "ephemeral")

    ann_resilient.short_gloss = "用户精修释义：有韧性的"
    ann_resilient.state = "edited"
    ann_ephemeral.state = "deleted"

    user_ann = Annotation(
        book_id=book.id,
        category_key="idiom",
        chapter_index=0,
        paragraph_id="c01-p001",
        exact="user custom phrase",
        short_gloss="用户自建",
        origin="user",
        state="active",
    )
    db_session.add(user_ann)
    db_session.commit()

    # Re-run external LLM generation / .ann.json import trying to overwrite all three
    reimport_payload = {
        "annotations": [
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "resilient",
                "short_gloss": "LLM 新覆盖释义（不应生效）",
                "note": "Should NOT overwrite edited",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "ephemeral",
                "short_gloss": "试图复活已删条目（不应生效）",
            },
            {
                "category_key": "idiom",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "user custom phrase",
                "short_gloss": "试图覆盖用户自建（不应生效）",
            },
            {
                "category_key": "vocab",
                "chapter_index": 0,
                "paragraph_id": "c01-p002",
                "exact": "brand new term",
                "short_gloss": "新增词条（应追加）",
            },
        ],
        "links": [],
        "entities": [],
    }
    stats2 = smart_merge_study_pack(db_session, book.id, reimport_payload)
    assert stats2["preserved_annotations"] == 3
    assert stats2["inserted_annotations"] == 1

    db_session.expire_all()
    final_anns = {a.exact: a for a in db_session.scalars(select(Annotation).where(Annotation.book_id == book.id)).all()}
    assert final_anns["resilient"].short_gloss == "用户精修释义：有韧性的"
    assert final_anns["ephemeral"].state == "deleted"
    assert final_anns["user custom phrase"].short_gloss == "用户自建"
    assert "brand new term" in final_anns

    exported = export_book_study_pack(db_session, book)
    exported_exacts = {a["exact"] for a in exported["annotations"]}
    assert "ephemeral" not in exported_exacts
    assert "resilient" in exported_exacts
    assert "brand new term" in exported_exacts
