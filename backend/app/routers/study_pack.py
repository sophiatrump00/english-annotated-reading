from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Annotation, Book, Entity, LegendCategory, Link
from app.routers.books import _book_to_out
from app.schemas import (
    AnnImportPayload,
    AnnotationCreate,
    AnnotationOut,
    AnnotationPatch,
    BatchCfiItem,
    BatchLinkCfiItem,
    EntityOut,
    LegendCategoryOut,
    LegendCategoryPatch,
    LinkCreate,
    LinkOut,
    LinkPatch,
    MergeStatsOut,
    SearchHitOut,
    StudyPackOut,
)
from app.services.merge_service import (
    export_book_study_pack,
    export_review_markdown,
    get_effective_legend_categories,
    smart_merge_study_pack,
)

router = APIRouter(tags=["study_pack"])


@router.get("/api/books/{book_id}/study-pack", response_model=StudyPackOut)
def get_study_pack(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")

    legends = get_effective_legend_categories(db, book_id)
    anns = list(
        db.scalars(
            select(Annotation)
            .where(Annotation.book_id == book_id, Annotation.state != "deleted")
            .order_by(Annotation.chapter_index, Annotation.paragraph_id)
        ).all()
    )
    links = list(
        db.scalars(
            select(Link)
            .where(Link.book_id == book_id, Link.state != "deleted")
            .order_by(Link.from_chapter, Link.from_pid)
        ).all()
    )
    entities = list(
        db.scalars(select(Entity).where(Entity.book_id == book_id)).all()
    )
    return StudyPackOut(
        book=_book_to_out(db, book),
        legend_categories=[LegendCategoryOut.model_validate(c) for c in legends],
        annotations=[AnnotationOut.model_validate(a) for a in anns],
        links=[LinkOut.model_validate(l) for l in links],
        entities=[EntityOut.model_validate(e) for e in entities],
    )


@router.post("/api/books/{book_id}/annotations", response_model=AnnotationOut)
def create_annotation(book_id: UUID, req: AnnotationCreate, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    ann = Annotation(
        book_id=book_id,
        category_key=req.category_key,
        style=req.style,
        chapter_index=req.chapter_index,
        paragraph_id=req.paragraph_id,
        exact=req.exact.strip(),
        prefix=req.prefix,
        suffix=req.suffix,
        cfi=req.cfi,
        short_gloss=req.short_gloss,
        note=req.note,
        sentence_zh=req.sentence_zh,
        starred=req.starred,
        origin="user",
        state="active",
    )
    db.add(ann)
    db.commit()
    db.refresh(ann)
    return AnnotationOut.model_validate(ann)


@router.patch("/api/annotations/{ann_id}", response_model=AnnotationOut)
def patch_annotation(ann_id: UUID, req: AnnotationPatch, db: Session = Depends(get_db)):
    ann = db.get(Annotation, ann_id)
    if not ann or ann.state == "deleted":
        raise HTTPException(status_code=404, detail="Annotation not found")

    content_changed = False
    for field in ("category_key", "style", "short_gloss", "note", "sentence_zh", "starred"):
        val = getattr(req, field)
        if val is not None:
            setattr(ann, field, val)
            content_changed = True

    if req.cfi is not None:
        ann.cfi = req.cfi

    # Only mark as edited if user actually modified content/metadata (not CFI cache writeback)
    if content_changed and ann.origin == "external":
        ann.state = "edited"

    db.commit()
    db.refresh(ann)
    return AnnotationOut.model_validate(ann)


@router.post("/api/books/{book_id}/annotations/batch-cfi")
def batch_update_annotation_cfi(
    book_id: UUID,
    items: list[BatchCfiItem],
    db: Session = Depends(get_db),
):
    updated = 0
    for item in items:
        ann = db.get(Annotation, item.id)
        if ann and ann.book_id == book_id and ann.cfi != item.cfi:
            ann.cfi = item.cfi
            updated += 1
    if updated:
        db.commit()
    return {"updated": updated}


@router.delete("/api/annotations/{ann_id}")
def delete_annotation(ann_id: UUID, db: Session = Depends(get_db)):
    ann = db.get(Annotation, ann_id)
    if not ann:
        raise HTTPException(status_code=404, detail="Annotation not found")
    # Soft delete guarantees smart-merge re-imports never resurrect user-deleted entries
    ann.state = "deleted"
    db.commit()
    return {"deleted": True, "id": str(ann_id)}


@router.post("/api/books/{book_id}/links", response_model=LinkOut)
def create_link(book_id: UUID, req: LinkCreate, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    lnk = Link(
        book_id=book_id,
        link_type=req.link_type,
        label=req.label or f"{req.from_exact} -> {req.to_exact}",
        color=req.color,
        line_style=req.line_style,
        from_chapter=req.from_chapter,
        from_pid=req.from_pid,
        from_exact=req.from_exact.strip(),
        from_prefix=req.from_prefix,
        from_suffix=req.from_suffix,
        from_cfi=req.from_cfi,
        to_chapter=req.to_chapter,
        to_pid=req.to_pid,
        to_exact=req.to_exact.strip(),
        to_prefix=req.to_prefix,
        to_suffix=req.to_suffix,
        to_cfi=req.to_cfi,
        note=req.note,
        origin="user",
        state="active",
    )
    db.add(lnk)
    db.commit()
    db.refresh(lnk)
    return LinkOut.model_validate(lnk)


@router.patch("/api/links/{link_id}", response_model=LinkOut)
def patch_link(link_id: UUID, req: LinkPatch, db: Session = Depends(get_db)):
    lnk = db.get(Link, link_id)
    if not lnk or lnk.state == "deleted":
        raise HTTPException(status_code=404, detail="Link not found")

    content_changed = False
    for field in ("link_type", "label", "color", "line_style", "note"):
        val = getattr(req, field)
        if val is not None:
            setattr(lnk, field, val)
            content_changed = True

    if req.from_cfi is not None:
        lnk.from_cfi = req.from_cfi
    if req.to_cfi is not None:
        lnk.to_cfi = req.to_cfi

    if content_changed and lnk.origin == "external":
        lnk.state = "edited"

    db.commit()
    db.refresh(lnk)
    return LinkOut.model_validate(lnk)


@router.post("/api/books/{book_id}/links/batch-cfi")
def batch_update_link_cfi(
    book_id: UUID,
    items: list[BatchLinkCfiItem],
    db: Session = Depends(get_db),
):
    updated = 0
    for item in items:
        lnk = db.get(Link, item.id)
        if not lnk or lnk.book_id != book_id:
            continue
        changed = False
        if item.from_cfi is not None and lnk.from_cfi != item.from_cfi:
            lnk.from_cfi = item.from_cfi
            changed = True
        if item.to_cfi is not None and lnk.to_cfi != item.to_cfi:
            lnk.to_cfi = item.to_cfi
            changed = True
        if changed:
            updated += 1
    if updated:
        db.commit()
    return {"updated": updated}


@router.delete("/api/links/{link_id}")
def delete_link(link_id: UUID, db: Session = Depends(get_db)):
    lnk = db.get(Link, link_id)
    if not lnk:
        raise HTTPException(status_code=404, detail="Link not found")
    lnk.state = "deleted"
    db.commit()
    return {"deleted": True, "id": str(link_id)}


@router.patch("/api/books/{book_id}/legend/{category_key}", response_model=LegendCategoryOut)
def patch_book_legend_category(
    book_id: UUID,
    category_key: str,
    req: LegendCategoryPatch,
    db: Session = Depends(get_db),
):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")

    cat = db.scalar(
        select(LegendCategory).where(
            LegendCategory.book_id == book_id,
            LegendCategory.category_key == category_key,
        )
    )
    if cat is None:
        base = db.scalar(
            select(LegendCategory).where(
                LegendCategory.book_id.is_(None),
                LegendCategory.category_key == category_key,
            )
        )
        cat = LegendCategory(
            book_id=book_id,
            category_key=category_key,
            label=base.label if base else category_key,
            description=base.description if base else "",
            color=base.color if base else "#5C7C99",
            style=base.style if base else "underline",
            show_in_immersive=base.show_in_immersive if base else True,
            show_in_intensive=base.show_in_intensive if base else True,
            visible=base.visible if base else True,
            sort_order=base.sort_order if base else 99,
        )
        db.add(cat)

    for field in ("label", "description", "color", "style", "show_in_immersive", "show_in_intensive", "visible"):
        val = getattr(req, field)
        if val is not None:
            setattr(cat, field, val)

    db.commit()
    db.refresh(cat)
    return LegendCategoryOut.model_validate(cat)


@router.get("/api/books/{book_id}/export.ann.json")
def export_book_ann_json(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    return export_book_study_pack(db, book)


@router.post("/api/books/{book_id}/import.ann.json", response_model=MergeStatsOut)
def import_book_ann_json(book_id: UUID, payload: AnnImportPayload, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    stats = smart_merge_study_pack(
        db=db,
        book_id=book.id,
        payload=payload.model_dump(),
        origin_for_new="external",
    )
    return MergeStatsOut(**stats)


@router.get("/api/export/all.ann.json")
def export_all_ann_json(db: Session = Depends(get_db)):
    books = list(db.scalars(select(Book).order_by(Book.created_at.desc())).all())
    return {
        "format": "english-annotated-reading.bundle.v2",
        "books": [export_book_study_pack(db, b) for b in books],
    }


@router.get("/api/export/review.md")
def export_review_md(book_id: UUID | None = None, db: Session = Depends(get_db)):
    md = export_review_markdown(db, book_id=book_id)
    return PlainTextResponse(md, media_type="text/markdown; charset=utf-8")


@router.get("/api/search", response_model=list[SearchHitOut])
def search_annotations(
    q: str = Query(..., min_length=1),
    starred_only: bool = False,
    db: Session = Depends(get_db),
):
    pattern = f"%{q.strip()}%"
    stmt = (
        select(Annotation, Book.title)
        .join(Book, Annotation.book_id == Book.id)
        .where(
            Annotation.state != "deleted",
            or_(
                Annotation.exact.ilike(pattern),
                Annotation.short_gloss.ilike(pattern),
                Annotation.note.ilike(pattern),
                Annotation.sentence_zh.ilike(pattern),
            ),
        )
        .order_by(Annotation.updated_at.desc())
        .limit(80)
    )
    if starred_only:
        stmt = stmt.where(Annotation.starred.is_(True))

    rows = db.execute(stmt).all()
    return [
        SearchHitOut(
            annotation_id=ann.id,
            book_id=ann.book_id,
            book_title=title,
            category_key=ann.category_key,
            chapter_index=ann.chapter_index,
            paragraph_id=ann.paragraph_id,
            exact=ann.exact,
            short_gloss=ann.short_gloss,
            note=ann.note,
            starred=ann.starred,
        )
        for ann, title in rows
    ]
