from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Annotation, Book, Entity, LegendCategory, Link


def smart_merge_study_pack(
    db: Session,
    book_id: UUID,
    payload: dict[str, Any],
    origin_for_new: str = "external",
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
            # Untouched external active record: refresh text explanation only
            existing.short_gloss = item.get("short_gloss", existing.short_gloss)
            existing.note = item.get("note", existing.note)
            existing.sentence_zh = item.get("sentence_zh", existing.sentence_zh)
            if item.get("style"):
                existing.style = item["style"]
            updated_annotations += 1
        else:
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
                starred=bool(item.get("starred", False)),
                origin=origin_for_new if item.get("origin") != "user" else "user",
                state="active",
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
                state="active",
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

    db.commit()
    return {
        "inserted_annotations": inserted_annotations,
        "updated_annotations": updated_annotations,
        "preserved_annotations": preserved_annotations,
        "inserted_links": inserted_links,
        "updated_links": updated_links,
        "preserved_links": preserved_links,
        "inserted_entities": inserted_entities,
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
