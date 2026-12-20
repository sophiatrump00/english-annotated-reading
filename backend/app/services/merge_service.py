from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Annotation, Book, BookNote, Entity, LegendCategory, Link, ParagraphNote
from app.pipeline.anchor_verifier import verify_annotations_and_links
from app.pipeline.epub_compiler import extract_chapters_from_epub


def smart_merge_study_pack(
    db: Session,
    book_id: UUID,
    payload: dict[str, Any],
    origin_for_new: str = "external",
    *,
    commit: bool = True,
    restore_edits: bool = False,
) -> dict[str, Any]:
    """
    Merge generated or imported .ann.json annotations/links/entities into PostgreSQL.
    NEVER overwrites or resurrects records with origin == 'user' or state IN ('edited', 'deleted').
    """
    existing_anns = list(
        db.scalars(select(Annotation).where(Annotation.book_id == book_id)).all()
    )
    ann_index: dict[tuple[int, str, str, str], Annotation] = {
        (a.chapter_index, a.paragraph_id, a.exact, a.category_key): a
        for a in existing_anns
    }

    inserted_annotations = 0
    updated_annotations = 0
    preserved_annotations = 0

    for item in payload.get("annotations", []):
        exact = (item.get("exact") or "").strip()
        if not exact:
            continue
        ch_idx = int(item.get("chapter_index", 0))
        pid = str(item.get("paragraph_id", ""))
        cat_key = str(item.get("category_key", "vocab"))
        key = (ch_idx, pid, exact, cat_key)

        existing = ann_index.get(key)
        if existing is not None:
            if existing.origin == "user" or existing.state in ("edited", "deleted"):
                preserved_annotations += 1
                continue
            # Untouched external active record: refresh text explanation & metadata
            existing.short_gloss = item.get("short_gloss", existing.short_gloss)
            existing.note = item.get("note", existing.note)
            existing.sentence_zh = item.get("sentence_zh", existing.sentence_zh)
            if item.get("context_sentence"):
                existing.context_sentence = item["context_sentence"]
            if item.get("style"):
                existing.style = item["style"]
            if item.get("tags") is not None:
                existing.tags = list(item["tags"])
            if item.get("extra_data"):
                merged_extra = dict(existing.extra_data or {})
                merged_extra.update(item["extra_data"])
                existing.extra_data = merged_extra
            updated_annotations += 1
        else:
            next_review_raw = item.get("next_review_at")
            next_review_dt = None
            if isinstance(next_review_raw, str) and next_review_raw:
                try:
                    next_review_dt = datetime.fromisoformat(next_review_raw)
                except ValueError:
                    next_review_dt = None
            new_ann = Annotation(
                book_id=book_id,
                category_key=cat_key,
                style=item.get("style"),
                chapter_index=ch_idx,
                paragraph_id=pid,
                exact=exact,
                prefix=item.get("prefix", ""),
                suffix=item.get("suffix", ""),
                cfi=item.get("cfi"),
                short_gloss=item.get("short_gloss", ""),
                note=item.get("note", ""),
                sentence_zh=item.get("sentence_zh", ""),
                context_sentence=item.get("context_sentence", ""),
                tags=list(item.get("tags") or []),
                extra_data=dict(item.get("extra_data") or {}),
                mastery_level=int(item.get("mastery_level", 0) or 0),
                ease_factor=float(item.get("ease_factor", 2.5) or 2.5),
                interval_days=int(item.get("interval_days", 0) or 0),
                review_count=int(item.get("review_count", 0) or 0),
                next_review_at=next_review_dt,
                starred=bool(item.get("starred", False)),
                origin=origin_for_new if item.get("origin") != "user" else "user",
                state="edited" if restore_edits and item.get("state") == "edited" else "active",
            )
            db.add(new_ann)
            ann_index[key] = new_ann
            inserted_annotations += 1

    existing_links = list(db.scalars(select(Link).where(Link.book_id == book_id)).all())
    link_index: dict[tuple[int, str, str, int, str, str, str], Link] = {
        (
            lnk.from_chapter,
            lnk.from_pid,
            lnk.from_exact,
            lnk.to_chapter,
            lnk.to_pid,
            lnk.to_exact,
            lnk.link_type,
        ): lnk
        for lnk in existing_links
    }

    inserted_links = 0
    updated_links = 0
    preserved_links = 0

    for item in payload.get("links", []):
        from_exact = (item.get("from_exact") or "").strip()
        to_exact = (item.get("to_exact") or "").strip()
        if not from_exact or not to_exact:
            continue
        f_ch = int(item.get("from_chapter", 0))
        f_pid = str(item.get("from_pid", ""))
        t_ch = int(item.get("to_chapter", 0))
        t_pid = str(item.get("to_pid", ""))
        l_type = str(item.get("link_type", "coreference"))
        key = (f_ch, f_pid, from_exact, t_ch, t_pid, to_exact, l_type)

        existing = link_index.get(key)
        if existing is not None:
            if existing.origin == "user" or existing.state in ("edited", "deleted"):
                preserved_links += 1
                continue
            existing.label = item.get("label", existing.label)
            existing.note = item.get("note", existing.note)
            if item.get("color"):
                existing.color = item["color"]
            if item.get("line_style"):
                existing.line_style = item["line_style"]
            updated_links += 1
        else:
            new_lnk = Link(
                book_id=book_id,
                link_type=l_type,
                label=item.get("label", f"{from_exact} -> {to_exact}"),
                color=item.get("color", "#5C7C99"),
                line_style=item.get("line_style", "solid"),
                from_chapter=f_ch,
                from_pid=f_pid,
                from_exact=from_exact,
                from_prefix=item.get("from_prefix", ""),
                from_suffix=item.get("from_suffix", ""),
                from_cfi=item.get("from_cfi"),
                to_chapter=t_ch,
                to_pid=t_pid,
                to_exact=to_exact,
                to_prefix=item.get("to_prefix", ""),
                to_suffix=item.get("to_suffix", ""),
                to_cfi=item.get("to_cfi"),
                note=item.get("note", ""),
                origin=origin_for_new if item.get("origin") != "user" else "user",
                state="edited" if restore_edits and item.get("state") == "edited" else "active",
            )
            db.add(new_lnk)
            link_index[key] = new_lnk
            inserted_links += 1

    existing_entities = {
        e.name: e
        for e in db.scalars(select(Entity).where(Entity.book_id == book_id)).all()
    }
    inserted_entities = 0
    for ent in payload.get("entities", []):
        name = (ent.get("name") or "").strip()
        if not name or name in existing_entities:
            continue
        new_ent = Entity(
            book_id=book_id,
            name=name,
            entity_type=ent.get("entity_type", "Character"),
            summary=ent.get("summary", ""),
            first_paragraph_id=ent.get("first_paragraph_id", ""),
        )
        db.add(new_ent)
        existing_entities[name] = new_ent
        inserted_entities += 1

    # Paragraph notes (layer 3) smart merge
    existing_pnotes = {
        (pn.chapter_index, pn.paragraph_id): pn
        for pn in db.scalars(select(ParagraphNote).where(ParagraphNote.book_id == book_id)).all()
    }
    inserted_paragraph_notes = 0
    preserved_paragraph_notes = 0
    for pn_item in payload.get("paragraph_notes", []):
        ch_idx = int(pn_item.get("chapter_index", 0))
        pid = str(pn_item.get("paragraph_id", "")).strip()
        if not pid:
            continue
        existing_pn = existing_pnotes.get((ch_idx, pid))
        if existing_pn is not None:
            if existing_pn.origin == "user" or existing_pn.state in ("edited", "deleted"):
                preserved_paragraph_notes += 1
                continue
            existing_pn.summary_zh = pn_item.get("summary_zh", existing_pn.summary_zh)
            existing_pn.note = pn_item.get("note", existing_pn.note)
            if pn_item.get("tags") is not None:
                existing_pn.tags = list(pn_item["tags"])
        else:
            new_pn = ParagraphNote(
                book_id=book_id,
                chapter_index=ch_idx,
                paragraph_id=pid,
                summary_zh=pn_item.get("summary_zh", ""),
                note=pn_item.get("note", ""),
                tags=list(pn_item.get("tags") or []),
                origin="user" if pn_item.get("origin") == "user" else origin_for_new,
                state="edited" if restore_edits and pn_item.get("state") == "edited" else "active",
            )
            db.add(new_pn)
            existing_pnotes[(ch_idx, pid)] = new_pn
            inserted_paragraph_notes += 1

    # Book / chapter notes (layer 4) merge without duplicating identical scope+chapter+title
    existing_bnotes = {
        (bn.scope, bn.chapter_index, bn.title, bn.note_type)
        for bn in db.scalars(select(BookNote).where(BookNote.book_id == book_id)).all()
    }
    inserted_book_notes = 0
    for bn_item in payload.get("book_notes", []):
        scope = bn_item.get("scope", "chapter")
        ch_idx = bn_item.get("chapter_index")
        title = (bn_item.get("title") or "").strip()
        note_type = bn_item.get("note_type", "summary")
        content = bn_item.get("content", "")
        if not content and not title:
            continue
        key = (scope, ch_idx, title, note_type)
        if key in existing_bnotes:
            continue
        db.add(
            BookNote(
                book_id=book_id,
                scope=scope,
                chapter_index=ch_idx,
                title=title,
                content=content,
                note_type=note_type,
            )
        )
        existing_bnotes.add(key)
        inserted_book_notes += 1

    if commit:
        db.commit()
    else:
        db.flush()
    return {
        "inserted_annotations": inserted_annotations,
        "updated_annotations": updated_annotations,
        "preserved_annotations": preserved_annotations,
        "inserted_links": inserted_links,
        "updated_links": updated_links,
        "preserved_links": preserved_links,
        "inserted_entities": inserted_entities,
        "inserted_paragraph_notes": inserted_paragraph_notes,
        "preserved_paragraph_notes": preserved_paragraph_notes,
        "inserted_book_notes": inserted_book_notes,
        "verification": payload.get("verification", {}),
    }


def get_effective_legend_categories(db: Session, book_id: UUID) -> list[LegendCategory]:
    global_cats = list(
        db.scalars(
            select(LegendCategory)
            .where(LegendCategory.book_id.is_(None))
            .order_by(LegendCategory.sort_order)
        ).all()
    )
    book_cats = {
        c.category_key: c
        for c in db.scalars(
            select(LegendCategory).where(LegendCategory.book_id == book_id)
        ).all()
    }
    merged: list[LegendCategory] = []
    seen: set[str] = set()
    for gc in global_cats:
        merged.append(book_cats.get(gc.category_key, gc))
        seen.add(gc.category_key)
    for key, bc in book_cats.items():
        if key not in seen:
            merged.append(bc)
    merged.sort(key=lambda x: x.sort_order)
    return merged


def export_book_study_pack(db: Session, book: Book) -> dict[str, Any]:
    legends = get_effective_legend_categories(db, book.id)
    anns = list(
        db.scalars(
            select(Annotation)
            .where(Annotation.book_id == book.id, Annotation.state != "deleted")
            .order_by(Annotation.chapter_index, Annotation.paragraph_id)
        ).all()
    )
    links = list(
        db.scalars(
            select(Link)
            .where(Link.book_id == book.id, Link.state != "deleted")
            .order_by(Link.from_chapter, Link.from_pid)
        ).all()
    )
    entities = list(
        db.scalars(select(Entity).where(Entity.book_id == book.id)).all()
    )
    paragraph_notes = list(
        db.scalars(
            select(ParagraphNote)
            .where(ParagraphNote.book_id == book.id, ParagraphNote.state != "deleted")
            .order_by(ParagraphNote.chapter_index, ParagraphNote.paragraph_id)
        ).all()
    )
    book_notes = list(
        db.scalars(
            select(BookNote)
            .where(BookNote.book_id == book.id)
            .order_by(BookNote.scope, BookNote.chapter_index, BookNote.updated_at.desc())
        ).all()
    )

    return {
        "format": "english-annotated-reading.ann.v2",
        "book_meta": {
            "id": str(book.id),
            "title": book.title,
            "author": book.author,
            "source_type": book.source_type,
            "generation_mode": book.generation_mode,
            "content_fingerprint": book.content_fingerprint,
        },
        "legend_categories": [
            {
                "category_key": c.category_key,
                "label": c.label,
                "description": c.description,
                "color": c.color,
                "style": c.style,
                "show_in_immersive": c.show_in_immersive,
                "show_in_intensive": c.show_in_intensive,
                "visible": c.visible,
            }
            for c in legends
        ],
        "annotations": [
            {
                "category_key": a.category_key,
                "style": a.style,
                "chapter_index": a.chapter_index,
                "paragraph_id": a.paragraph_id,
                "exact": a.exact,
                "prefix": a.prefix,
                "suffix": a.suffix,
                "cfi": a.cfi,
                "short_gloss": a.short_gloss,
                "note": a.note,
                "sentence_zh": a.sentence_zh,
                "context_sentence": a.context_sentence,
                "tags": a.tags or [],
                "extra_data": a.extra_data or {},
                "mastery_level": a.mastery_level,
                "ease_factor": a.ease_factor,
                "interval_days": a.interval_days,
                "review_count": a.review_count,
                "next_review_at": a.next_review_at.isoformat() if a.next_review_at else None,
                "starred": a.starred,
                "origin": a.origin,
                "state": a.state,
            }
            for a in anns
        ],
        "links": [
            {
                "link_type": l.link_type,
                "label": l.label,
                "color": l.color,
                "line_style": l.line_style,
                "from_chapter": l.from_chapter,
                "from_pid": l.from_pid,
                "from_exact": l.from_exact,
                "from_prefix": l.from_prefix,
                "from_suffix": l.from_suffix,
                "from_cfi": l.from_cfi,
                "to_chapter": l.to_chapter,
                "to_pid": l.to_pid,
                "to_exact": l.to_exact,
                "to_prefix": l.to_prefix,
                "to_suffix": l.to_suffix,
                "to_cfi": l.to_cfi,
                "note": l.note,
                "origin": l.origin,
                "state": l.state,
            }
            for l in links
        ],
        "entities": [
            {
                "name": e.name,
                "entity_type": e.entity_type,
                "summary": e.summary,
                "first_paragraph_id": e.first_paragraph_id,
            }
            for e in entities
        ],
        "paragraph_notes": [
            {
                "chapter_index": pn.chapter_index,
                "paragraph_id": pn.paragraph_id,
                "summary_zh": pn.summary_zh,
                "note": pn.note,
                "tags": pn.tags or [],
                "origin": pn.origin,
                "state": pn.state,
            }
            for pn in paragraph_notes
        ],
        "book_notes": [
            {
                "scope": bn.scope,
                "chapter_index": bn.chapter_index,
                "title": bn.title,
                "content": bn.content,
                "note_type": bn.note_type,
            }
            for bn in book_notes
        ],
    }


def export_review_markdown(db: Session, book_id: UUID | None = None) -> str:
    stmt = (
        select(Annotation, Book.title)
        .join(Book, Annotation.book_id == Book.id)
        .where(Annotation.starred.is_(True), Annotation.state != "deleted")
        .order_by(Book.title, Annotation.chapter_index, Annotation.paragraph_id)
    )
    if book_id is not None:
        stmt = stmt.where(Annotation.book_id == book_id)

    rows = db.execute(stmt).all()
    if not rows:
        return "# 一分钟回顾清单\n\n暂无星标收藏条目。\n"

    lines = ["# ☆ 英语精读一分钟回顾清单\n"]
    current_title = None
    for ann, book_title in rows:
        if book_title != current_title:
            current_title = book_title
            lines.append(f"\n## {book_title}\n")
        lines.append(f"- **{ann.exact}** (`{ann.category_key}` · {ann.paragraph_id})")
        if ann.short_gloss:
            lines.append(f"  - 释义：{ann.short_gloss}")
        if ann.note:
            lines.append(f"  - 笔记：{ann.note}")
        if ann.sentence_zh:
            lines.append(f"  - 译文：{ann.sentence_zh}")
    return "\n".join(lines) + "\n"


def verify_and_merge_study_pack(
    db: Session,
    book: Book,
    payload: dict[str, Any],
    *,
    verify_anchors: bool = True,
    origin_for_new: str = "external",
) -> dict[str, Any]:
    """
    Verify incoming external annotations/links against the canonical EPUB chapters
    before running smart-merge into PostgreSQL.
    """
    merged_payload = dict(payload)
    if verify_anchors:
        epub_path = Path(book.epub_path) if book.epub_path else None
        if epub_path and epub_path.is_file():
            chapters = extract_chapters_from_epub(epub_path)
            ver = verify_annotations_and_links(
                chapters,
                list(merged_payload.get("annotations") or []),
                list(merged_payload.get("links") or []),
            )
            merged_payload["annotations"] = ver.annotations
            merged_payload["links"] = ver.links
            merged_payload["verification"] = ver.summary()
        else:
            merged_payload["verification"] = {"skipped": True, "reason": "epub_missing"}

    return smart_merge_study_pack(
        db=db,
        book_id=book.id,
        payload=merged_payload,
        origin_for_new=origin_for_new,
    )


def build_book_calibration_report(
    db: Session,
    book: Book,
    chapter_index: int | None = None,
) -> dict[str, Any]:
    """
    Compute user calibration feedback (precision/recall + deleted/edited/user-added items)
    for a book or a specific chapter.
    """
    stmt = (
        select(Annotation)
        .where(Annotation.book_id == book.id)
        .order_by(Annotation.chapter_index, Annotation.paragraph_id)
    )
    if chapter_index is not None:
        stmt = stmt.where(Annotation.chapter_index == chapter_index)
    rows = list(db.scalars(stmt).all())

    external_kept: list[Annotation] = []
    external_edited: list[Annotation] = []
    external_deleted: list[Annotation] = []
    user_added: list[Annotation] = []

    by_category: dict[str, dict[str, int]] = {}

    def _cat_bucket(cat: str) -> dict[str, int]:
        if cat not in by_category:
            by_category[cat] = {"kept": 0, "edited": 0, "deleted": 0, "user_added": 0}
        return by_category[cat]

    for ann in rows:
        bucket = _cat_bucket(ann.category_key)
        if ann.origin == "external":
            if ann.state == "active":
                external_kept.append(ann)
                bucket["kept"] += 1
            elif ann.state == "edited":
                external_edited.append(ann)
                bucket["edited"] += 1
            elif ann.state == "deleted":
                external_deleted.append(ann)
                bucket["deleted"] += 1
        elif ann.origin == "user" and ann.state != "deleted":
            user_added.append(ann)
            bucket["user_added"] += 1

    external_total = len(external_kept) + len(external_edited) + len(external_deleted)
    accepted = len(external_kept) + len(external_edited)
    precision = round(accepted / external_total, 4) if external_total > 0 else None
    recall = (
        round(accepted / (accepted + len(user_added)), 4)
        if (accepted + len(user_added)) > 0
        else None
    )

    return {
        "book_id": str(book.id),
        "book_title": book.title,
        "chapter_index": chapter_index,
        "summary": {
            "external_total": external_total,
            "kept": len(external_kept),
            "edited": len(external_edited),
            "deleted": len(external_deleted),
            "user_added": len(user_added),
            "precision": precision,
            "recall": recall,
        },
        "by_category": by_category,
        "deleted_items": [
            {
                "exact": a.exact,
                "category_key": a.category_key,
                "chapter_index": a.chapter_index,
                "paragraph_id": a.paragraph_id,
                "short_gloss": a.short_gloss,
            }
            for a in external_deleted
        ],
        "edited_items": [
            {
                "exact": a.exact,
                "category_key": a.category_key,
                "chapter_index": a.chapter_index,
                "paragraph_id": a.paragraph_id,
                "short_gloss": a.short_gloss,
                "note": a.note,
            }
            for a in external_edited
        ],
        "user_added_items": [
            {
                "exact": a.exact,
                "category_key": a.category_key,
                "chapter_index": a.chapter_index,
                "paragraph_id": a.paragraph_id,
                "short_gloss": a.short_gloss,
                "note": a.note,
                "context_sentence": a.context_sentence,
            }
            for a in user_added
        ],
    }


def build_personal_lexicon(db: Session) -> dict[str, Any]:
    """
    Aggregate personal vocabulary profile across all books:
    mastered terms, dismissed external terms, active learning terms, and user-preferred categories.
    """
    rows = list(db.scalars(select(Annotation)).all())

    mastered_set: set[str] = set()
    dismissed_map: dict[str, dict[str, Any]] = {}
    learning_map: dict[str, dict[str, Any]] = {}
    user_pref_cats: dict[str, int] = {}

    for ann in rows:
        term = re.sub(r"\s+", " ", (ann.exact or "").strip()).lower()
        if not term:
            continue

        if ann.origin == "user" and ann.state != "deleted":
            user_pref_cats[ann.category_key] = user_pref_cats.get(ann.category_key, 0) + 1

        if ann.state != "deleted" and ann.mastery_level >= 3:
            mastered_set.add(term)
        elif ann.origin == "external" and ann.state == "deleted":
            entry = dismissed_map.get(term)
            if entry is None:
                dismissed_map[term] = {
                    "term": term,
                    "count": 1,
                    "categories": [ann.category_key],
                }
            else:
                entry["count"] += 1
                if ann.category_key not in entry["categories"]:
                    entry["categories"].append(ann.category_key)
        elif (
            ann.state != "deleted"
            and ann.mastery_level < 3
            and ann.category_key in ("vocab", "idiom", "nuance")
        ):
            existing_l = learning_map.get(term)
            if existing_l is None or ann.starred or ann.mastery_level > existing_l["mastery_level"]:
                learning_map[term] = {
                    "term": term,
                    "mastery_level": ann.mastery_level,
                    "starred": ann.starred,
                    "category_key": ann.category_key,
                    "short_gloss": ann.short_gloss,
                }

    mastered_terms = sorted(mastered_set)
    dismissed_terms = sorted(
        dismissed_map.values(),
        key=lambda x: (-x["count"], x["term"]),
    )
    learning_terms = sorted(
        learning_map.values(),
        key=lambda x: (not x["starred"], x["term"]),
    )

    return {
        "summary": {
            "mastered_count": len(mastered_terms),
            "dismissed_count": len(dismissed_terms),
            "learning_count": len(learning_terms),
            "user_added_total": sum(user_pref_cats.values()),
        },
        "mastered_terms": mastered_terms,
        "dismissed_terms": dismissed_terms,
        "learning_terms": learning_terms,
        "user_preferred_categories": user_pref_cats,
    }
