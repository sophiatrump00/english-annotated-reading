from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import threading
import zipfile
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.database import get_db
from app.models import Annotation, Book, BookNote, Entity, LegendCategory, Link, ParagraphNote
from app.pipeline.epub_compiler import build_epub_section_map
from app.routers.books import _book_to_out
from app.schemas import (
    AnnImportPayload,
    AnnotationCreate,
    AnnotationOut,
    AnnotationPatch,
    BatchCfiItem,
    BatchLinkCfiItem,
    BookNoteCreate,
    BookNoteOut,
    BookNotePatch,
    ChapterStudyPackOut,
    EntityOut,
    LegendCategoryOut,
    LegendCategoryPatch,
    LinkCreate,
    LinkOut,
    LinkPatch,
    MergeStatsOut,
    ParagraphNoteCreate,
    ParagraphNoteOut,
    ParagraphNotePatch,
    ReaderMetaOut,
    RestorePresetRequest,
    SearchHitOut,
    StudyPackOut,
)
from app.services.merge_service import (
    _deep_merge_extra_data,
    build_book_calibration_report,
    build_personal_lexicon,
    export_book_study_pack,
    export_review_markdown,
    extract_preset_fields,
    find_verifiable_preset_for_annotation,
    get_effective_legend_categories,
    smart_merge_study_pack,
    verify_and_merge_study_pack,
)

router = APIRouter(tags=["study_pack"])

VOCAB_CATS = ("vocab", "idiom", "nuance")
AUTO_ENRICH_KEYS = ("phonetic", "pos", "lemma", "en_def")

_ANN_LOCKS_GUARD = threading.Lock()
_ANN_LOCKS: dict[UUID, threading.Lock] = {}


@contextmanager
def _annotation_write_lock(ann_id: UUID):
    """Serialize concurrent in-process writes for the same annotation ID (protects SQLite & threads)."""
    with _ANN_LOCKS_GUARD:
        lock = _ANN_LOCKS.get(ann_id)
        if lock is None:
            lock = threading.Lock()
            _ANN_LOCKS[ann_id] = lock
    lock.acquire()
    try:
        yield
    finally:
        lock.release()


def _lock_annotation(db: Session, ann_id: UUID) -> Annotation | None:
    """Re-read the latest persisted Annotation row, taking FOR UPDATE lock on PostgreSQL."""
    stmt = select(Annotation).where(Annotation.id == ann_id).execution_options(populate_existing=True)
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def _ann_to_out(ann: Annotation) -> AnnotationOut:
    out = AnnotationOut.model_validate(ann)
    out.has_preset = bool(ann.preset_snapshot)
    return out


def _get_epub_section_map(book: Book) -> dict[str, Any]:
    epub_path = Path(book.epub_path) if book.epub_path else None
    if not epub_path or not epub_path.is_file():
        return {"spine_count": 0, "logical_chapter_count": 0, "spine_to_chapter": {}, "chapter_to_spine": {}}
    try:
        return build_epub_section_map(epub_path)
    except Exception:
        return {"spine_count": 0, "logical_chapter_count": 0, "spine_to_chapter": {}, "chapter_to_spine": {}}


def _get_epub_chapter_count(book: Book) -> int:
    sec_map = _get_epub_section_map(book)
    if sec_map["logical_chapter_count"] > 0:
        return int(sec_map["logical_chapter_count"])
    epub_path = Path(book.epub_path) if book.epub_path else None
    if not epub_path or not epub_path.is_file():
        return 0
    try:
        with zipfile.ZipFile(epub_path) as archive:
            ch_files = [
                name
                for name in archive.namelist()
                if name.startswith("OEBPS/chapters/ch") and name.endswith(".xhtml")
            ]
            if ch_files:
                return len(ch_files)
            # Fallback for native uploaded EPUBs: count spine items in OPF
            opf_names = [n for n in archive.namelist() if n.endswith(".opf")]
            if opf_names:
                import xml.etree.ElementTree as ET

                root = ET.fromstring(archive.read(opf_names[0]))
                itemrefs = [el for el in root.iter() if el.tag.endswith("itemref")]
                if itemrefs:
                    return len(itemrefs)
    except Exception:
        pass
    return 0


def _make_etag(*parts: Any) -> str:
    raw = "|".join(str(p) for p in parts).encode("utf-8")
    return f'W/"{hashlib.sha1(raw).hexdigest()[:16]}"'


@router.get("/api/books/{book_id}/reader/meta", response_model=ReaderMetaOut)
def get_reader_meta(
    book_id: UUID,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")

    # Compute chapter annotation counts & last update timestamp for ETag
    ch_rows = db.execute(
        select(Annotation.chapter_index, func.count(), func.max(Annotation.updated_at))
        .where(Annotation.book_id == book_id, Annotation.state != "deleted")
        .group_by(Annotation.chapter_index)
    ).all()
    ch_counts = {str(r[0]): int(r[1]) for r in ch_rows}
    max_ann_ts = max((r[2] for r in ch_rows if r[2] is not None), default=None)

    entities_count = int(
        db.scalar(select(func.count()).select_from(Entity).where(Entity.book_id == book_id)) or 0
    )
    book_notes_count = int(
        db.scalar(
            select(func.count()).select_from(BookNote).where(
                BookNote.book_id == book_id, BookNote.state != "deleted"
            )
        ) or 0
    )
    app_rows = db.execute(
        select(Annotation.category_key, Annotation.extra_data).where(
            Annotation.book_id == book_id, Annotation.state != "deleted"
        )
    ).all()
    appreciation_count = sum(
        1
        for cat_key, extra in app_rows
        if cat_key == "rhetoric" or (isinstance(extra, dict) and bool(extra.get("appreciation")))
    )

    sec_map = _get_epub_section_map(book)
    epub_ch_count = int(sec_map["logical_chapter_count"]) or _get_epub_chapter_count(book)
    max_ann_ch = max((int(k) + 1 for k in ch_counts), default=1)
    chapter_count = max(epub_ch_count, max_ann_ch, 1)

    legends = get_effective_legend_categories(db, book_id)
    legend_sig = json.dumps(
        [
            (
                c.category_key,
                c.label,
                c.color,
                c.style,
                bool(c.visible),
                bool(c.show_in_immersive),
                bool(c.show_in_intensive),
            )
            for c in legends
        ],
        ensure_ascii=False,
    )
    etag = _make_etag(
        book.id,
        book.title,
        book.author,
        book.content_fingerprint,
        book.pack_version or 1,
        max_ann_ts.isoformat() if max_ann_ts else "",
        sum(ch_counts.values()),
        entities_count,
        appreciation_count,
        book_notes_count,
        json.dumps(book.preferences or {}, sort_keys=True, ensure_ascii=False),
        json.dumps(book.reading_progress or {}, sort_keys=True, ensure_ascii=False),
        legend_sig,
    )
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-cache"})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-cache"

    return ReaderMetaOut(
        book=_book_to_out(db, book),
        legend_categories=[LegendCategoryOut.model_validate(c) for c in legends],
        content_fingerprint=book.content_fingerprint,
        pack_version=book.pack_version or 1,
        chapter_count=chapter_count,
        chapter_annotation_counts=ch_counts,
        entities_count=entities_count,
        appreciation_count=appreciation_count,
        book_notes_count=book_notes_count,
        spine_to_chapter=sec_map["spine_to_chapter"],
        chapter_to_spine=sec_map["chapter_to_spine"],
    )


@router.get("/api/books/{book_id}/study-pack/chapters/{chapter_index}", response_model=ChapterStudyPackOut)
def get_chapter_study_pack(
    book_id: UUID,
    chapter_index: int,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    if chapter_index < 0:
        raise HTTPException(status_code=404, detail="Chapter index out of range")

    epub_ch_count = _get_epub_chapter_count(book)
    if epub_ch_count > 0 and chapter_index >= epub_ch_count:
        raise HTTPException(status_code=404, detail="Chapter index out of range")

    anns = list(
        db.scalars(
            select(Annotation)
            .where(
                Annotation.book_id == book_id,
                Annotation.chapter_index == chapter_index,
                Annotation.state != "deleted",
            )
            .order_by(Annotation.paragraph_id, Annotation.id)
        ).all()
    )
    raw_links = list(
        db.scalars(
            select(Link)
            .where(
                Link.book_id == book_id,
                Link.state != "deleted",
                or_(Link.from_chapter == chapter_index, Link.to_chapter == chapter_index),
            )
            .order_by(Link.from_chapter, Link.from_pid, Link.id)
        ).all()
    )
    # Deduplicate links by ID (for intra-chapter links matching both sides)
    seen_link_ids: set[UUID] = set()
    links: list[Link] = []
    for lnk in raw_links:
        if lnk.id not in seen_link_ids:
            seen_link_ids.add(lnk.id)
            links.append(lnk)

    paragraph_notes = list(
        db.scalars(
            select(ParagraphNote)
            .where(
                ParagraphNote.book_id == book_id,
                ParagraphNote.chapter_index == chapter_index,
                ParagraphNote.state != "deleted",
            )
            .order_by(ParagraphNote.paragraph_id)
        ).all()
    )
    book_notes = list(
        db.scalars(
            select(BookNote)
            .where(
                BookNote.book_id == book_id,
                BookNote.state != "deleted",
                BookNote.scope == "chapter",
                BookNote.chapter_index == chapter_index,
            )
            .order_by(BookNote.updated_at.desc())
        ).all()
    )

    latest_ts = max(
        [
            *[a.updated_at for a in anns],
            *[l.updated_at for l in links],
            *[p.updated_at for p in paragraph_notes],
            *[b.updated_at for b in book_notes],
        ],
        default=None,
    )
    etag = _make_etag(
        book.id,
        chapter_index,
        book.content_fingerprint,
        book.pack_version or 1,
        len(anns),
        len(links),
        len(paragraph_notes),
        len(book_notes),
        latest_ts.isoformat() if latest_ts else "",
    )
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-cache"})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-cache"

    return ChapterStudyPackOut(
        book_id=book.id,
        chapter_index=chapter_index,
        content_fingerprint=book.content_fingerprint,
        pack_version=book.pack_version or 1,
        annotations=[_ann_to_out(a) for a in anns],
        links=[LinkOut.model_validate(l) for l in links],
        paragraph_notes=[ParagraphNoteOut.model_validate(p) for p in paragraph_notes],
        book_notes=[BookNoteOut.model_validate(b) for b in book_notes],
    )


@router.get("/api/books/{book_id}/entities")
def list_book_entities(
    book_id: UUID,
    q: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    stmt = select(Entity).where(Entity.book_id == book_id)
    if q and q.strip():
        pat = f"%{q.strip()}%"
        stmt = stmt.where(or_(Entity.name.ilike(pat), Entity.summary.ilike(pat)))
    all_rows = list(db.scalars(stmt.order_by(Entity.name)).all())
    page = all_rows[offset : offset + limit]
    return {
        "total": len(all_rows),
        "offset": offset,
        "limit": limit,
        "items": [EntityOut.model_validate(e) for e in page],
    }


@router.get("/api/books/{book_id}/appreciations")
def list_book_appreciations(
    book_id: UUID,
    chapter_index: int | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    stmt = select(Annotation).where(
        Annotation.book_id == book_id,
        Annotation.state != "deleted",
    )
    if chapter_index is not None:
        stmt = stmt.where(Annotation.chapter_index == chapter_index)
    rows = list(
        db.scalars(stmt.order_by(Annotation.chapter_index, Annotation.paragraph_id)).all()
    )
    app_rows = [
        a
        for a in rows
        if a.category_key == "rhetoric" or (isinstance(a.extra_data, dict) and bool(a.extra_data.get("appreciation")))
    ]
    page = app_rows[offset : offset + limit]
    return {
        "total": len(app_rows),
        "offset": offset,
        "limit": limit,
        "items": [_ann_to_out(a) for a in page],
    }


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
    paragraph_notes = list(
        db.scalars(
            select(ParagraphNote)
            .where(ParagraphNote.book_id == book_id, ParagraphNote.state != "deleted")
            .order_by(ParagraphNote.chapter_index, ParagraphNote.paragraph_id)
        ).all()
    )
    book_notes = list(
        db.scalars(
            select(BookNote)
            .where(BookNote.book_id == book_id, BookNote.state != "deleted")
            .order_by(BookNote.scope, BookNote.chapter_index, BookNote.updated_at.desc())
        ).all()
    )
    return StudyPackOut(
        book=_book_to_out(db, book),
        legend_categories=[LegendCategoryOut.model_validate(c) for c in legends],
        annotations=[_ann_to_out(a) for a in anns],
        links=[LinkOut.model_validate(l) for l in links],
        entities=[EntityOut.model_validate(e) for e in entities],
        paragraph_notes=[ParagraphNoteOut.model_validate(p) for p in paragraph_notes],
        book_notes=[BookNoteOut.model_validate(b) for b in book_notes],
    )


@router.post("/api/books/{book_id}/annotations", response_model=AnnotationOut)
def create_annotation(book_id: UUID, req: AnnotationCreate, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    in_review = (
        bool(req.in_personal_review)
        if req.in_personal_review is not None
        else (req.category_key in VOCAB_CATS)
    )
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
        context_sentence=req.context_sentence,
        tags=req.tags,
        extra_data=req.extra_data,
        sync_scope=req.sync_scope,
        in_personal_review=in_review,
        starred=req.starred,
        origin="user",
        state="active",
    )
    db.add(ann)
    db.commit()
    db.refresh(ann)
    return _ann_to_out(ann)


@router.patch("/api/annotations/{ann_id}", response_model=AnnotationOut)
def patch_annotation(ann_id: UUID, req: AnnotationPatch, db: Session = Depends(get_db)):
    with _annotation_write_lock(ann_id):
        ann = _lock_annotation(db, ann_id)
        if not ann or ann.state == "deleted":
            raise HTTPException(status_code=404, detail="Annotation not found")

        # Auto-enrichment path (e.g., lazy IPA/pos/en_def fill): NEVER marks record as edited
        # and NEVER overwrites existing non-empty values or user notes.
        if req.is_auto_enrichment:
            if req.extra_data:
                cur_extra = dict(ann.extra_data or {})
                changed = False
                for k in AUTO_ENRICH_KEYS:
                    val = req.extra_data.get(k)
                    if val and not cur_extra.get(k):
                        cur_extra[k] = val
                        changed = True
                if changed:
                    ann.extra_data = cur_extra
                    flag_modified(ann, "extra_data")
                    db.commit()
                    db.refresh(ann)
            return _ann_to_out(ann)

        # Strict optimistic concurrency check for offline sync conflict detection
        if req.expected_updated_at is not None and ann.updated_at is not None:
            exp = req.expected_updated_at
            cur = ann.updated_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if cur.tzinfo is None:
                cur = cur.replace(tzinfo=timezone.utc)
            if cur > exp:
                return JSONResponse(
                    status_code=409,
                    content={
                        "detail": "conflict",
                        "server_annotation": _ann_to_out(ann).model_dump(mode="json"),
                    },
                )

        # Snapshot pre-edit external fields before the FIRST user edit
        user_editing_text = any(
            getattr(req, f) is not None
            for f in ("short_gloss", "note", "extra_data", "sentence_zh", "category_key", "style", "tags")
        )
        if (
            user_editing_text
            and ann.origin == "external"
            and ann.state == "active"
            and not ann.preset_snapshot
        ):
            ann.preset_snapshot = {
                "initial": {
                    "source": "pre_edit_snapshot",
                    **extract_preset_fields(ann.short_gloss, ann.note, ann.extra_data),
                }
            }
            flag_modified(ann, "preset_snapshot")

        content_changed = False
        for field in (
            "category_key",
            "style",
            "short_gloss",
            "note",
            "sentence_zh",
            "context_sentence",
            "tags",
            "mastery_level",
            "starred",
            "in_personal_review",
        ):
            val = getattr(req, field)
            if val is not None:
                setattr(ann, field, val)
                if field not in ("mastery_level", "starred", "in_personal_review"):
                    content_changed = True

        if req.sync_scope is not None:
            ann.sync_scope = req.sync_scope

        # Starring a vocab/idiom/nuance item adds it to personal review; starring a sentence does NOT
        if req.starred is True and req.in_personal_review is None and ann.category_key in VOCAB_CATS:
            ann.in_personal_review = True

        if req.extra_data is not None:
            if req.merge_extra_data:
                ann.extra_data = _deep_merge_extra_data(ann.extra_data, req.extra_data)
            else:
                ann.extra_data = dict(req.extra_data)
            flag_modified(ann, "extra_data")
            content_changed = True

        if req.cfi is not None:
            ann.cfi = req.cfi

        # Only mark as edited if user actually modified content/metadata (not CFI cache or auto-enrichment)
        if content_changed and ann.origin == "external":
            ann.state = "edited"

        db.commit()
        db.refresh(ann)
        return _ann_to_out(ann)


@router.get("/api/annotations/{ann_id}/preset")
def get_annotation_preset(ann_id: UUID, db: Session = Depends(get_db)):
    ann = db.get(Annotation, ann_id)
    if not ann or ann.state == "deleted":
        raise HTTPException(status_code=404, detail="Annotation not found")

    snap = dict(ann.preset_snapshot or {})
    initial = snap.get("initial")
    latest = snap.get("latest")

    # Recover verifiable preset from source pack if legacy edited annotation lacks snapshot
    if not initial and ann.origin == "external":
        book = db.get(Book, ann.book_id)
        if book:
            recovered = find_verifiable_preset_for_annotation(db, book, ann)
            if recovered:
                initial = recovered

    if not initial and not latest:
        return {
            "has_preset": False,
            "source": None,
            "preset": None,
            "latest_preset": None,
            "diff_fields": [],
        }

    ref = initial or latest
    cur = extract_preset_fields(ann.short_gloss, ann.note, ann.extra_data)
    diff_fields: list[str] = []
    if cur["short_gloss"] != ref.get("short_gloss", ""):
        diff_fields.append("short_gloss")
    if cur["note"] != ref.get("note", ""):
        diff_fields.append("note")
    cur_app = cur.get("appreciation") or {}
    ref_app = ref.get("appreciation") or {}
    for af in ("craft_tags", "plain_rewrite", "why_it_works", "takeaway"):
        if cur_app.get(af) != ref_app.get(af):
            diff_fields.append(af)

    return {
        "has_preset": True,
        "source": ref.get("source"),
        "preset": initial,
        "latest_preset": latest,
        "current": cur,
        "diff_fields": diff_fields,
    }


@router.post("/api/annotations/{ann_id}/restore-preset")
def restore_annotation_preset(
    ann_id: UUID,
    req: RestorePresetRequest,
    db: Session = Depends(get_db),
):
    with _annotation_write_lock(ann_id):
        ann = _lock_annotation(db, ann_id)
        if not ann or ann.state == "deleted":
            raise HTTPException(status_code=404, detail="Annotation not found")

        snap = dict(ann.preset_snapshot or {})
        target = snap.get("latest") if req.use_latest and snap.get("latest") else snap.get("initial")
        if not target and ann.origin == "external":
            book = db.get(Book, ann.book_id)
            if book:
                target = find_verifiable_preset_for_annotation(db, book, ann)
        if not target:
            raise HTTPException(status_code=404, detail="暂无可恢复的预设版本")

        valid_fields = {"short_gloss", "note", "craft_tags", "plain_rewrite", "why_it_works", "takeaway"}
        fields = [f for f in (req.fields or list(valid_fields)) if f in valid_fields]
        if not fields:
            fields = list(valid_fields)

        previous_values: dict[str, Any] = {}
        cur_extra = dict(ann.extra_data or {})
        cur_app = dict(cur_extra.get("appreciation") or {}) if isinstance(cur_extra.get("appreciation"), dict) else {}
        target_app = target.get("appreciation") or {}
        app_changed = False

        for f in fields:
            if f == "short_gloss":
                previous_values["short_gloss"] = ann.short_gloss
                ann.short_gloss = str(target.get("short_gloss") or "")
            elif f == "note":
                previous_values["note"] = ann.note
                ann.note = str(target.get("note") or "")
            elif f in ("craft_tags", "plain_rewrite", "why_it_works", "takeaway"):
                if f == "craft_tags":
                    previous_values[f] = list(cur_app.get(f) or [])
                    cur_app[f] = list(target_app.get(f) or [])
                else:
                    previous_values[f] = str(cur_app.get(f) or "")
                    cur_app[f] = str(target_app.get(f) or "")
                app_changed = True

        if app_changed:
            cur_extra["appreciation"] = cur_app
            ann.extra_data = cur_extra
            flag_modified(ann, "extra_data")

        db.commit()
        db.refresh(ann)
        return {
            "annotation": _ann_to_out(ann),
            "previous_values": previous_values,
            "restored_fields": fields,
        }


@router.post("/api/books/{book_id}/annotations/batch-cfi")
def batch_update_annotation_cfi(
    book_id: UUID,
    items: list[BatchCfiItem],
    db: Session = Depends(get_db),
):
    updated = 0
    for item in items:
        res = db.execute(
            update(Annotation)
            .where(
                Annotation.id == item.id,
                Annotation.book_id == book_id,
                or_(Annotation.cfi.is_(None), Annotation.cfi != item.cfi),
            )
            .values(cfi=item.cfi, updated_at=Annotation.updated_at)
        )
        updated += int(res.rowcount or 0)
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


@router.post("/api/books/{book_id}/paragraph-notes", response_model=ParagraphNoteOut)
def upsert_paragraph_note(book_id: UUID, req: ParagraphNoteCreate, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    existing = db.scalar(
        select(ParagraphNote).where(
            ParagraphNote.book_id == book_id,
            ParagraphNote.chapter_index == req.chapter_index,
            ParagraphNote.paragraph_id == req.paragraph_id,
        )
    )
    if existing is not None:
        existing.summary_zh = req.summary_zh
        existing.note = req.note
        existing.tags = req.tags
        existing.state = "active" if existing.origin == "user" else "edited"
        db.commit()
        db.refresh(existing)
        return ParagraphNoteOut.model_validate(existing)

    pn = ParagraphNote(
        book_id=book_id,
        chapter_index=req.chapter_index,
        paragraph_id=req.paragraph_id,
        summary_zh=req.summary_zh,
        note=req.note,
        tags=req.tags,
        origin="user",
        state="active",
    )
    db.add(pn)
    db.commit()
    db.refresh(pn)
    return ParagraphNoteOut.model_validate(pn)


@router.patch("/api/paragraph-notes/{note_id}", response_model=ParagraphNoteOut)
def patch_paragraph_note(note_id: UUID, req: ParagraphNotePatch, db: Session = Depends(get_db)):
    pn = db.get(ParagraphNote, note_id)
    if not pn or pn.state == "deleted":
        raise HTTPException(status_code=404, detail="Paragraph note not found")
    for field in ("summary_zh", "note", "tags"):
        val = getattr(req, field)
        if val is not None:
            setattr(pn, field, val)
    if pn.origin == "external":
        pn.state = "edited"
    db.commit()
    db.refresh(pn)
    return ParagraphNoteOut.model_validate(pn)


@router.delete("/api/paragraph-notes/{note_id}")
def delete_paragraph_note(note_id: UUID, db: Session = Depends(get_db)):
    pn = db.get(ParagraphNote, note_id)
    if not pn:
        raise HTTPException(status_code=404, detail="Paragraph note not found")
    pn.state = "deleted"
    db.commit()
    return {"deleted": True, "id": str(note_id)}


@router.get("/api/books/{book_id}/notes", response_model=list[BookNoteOut])
def list_book_notes(book_id: UUID, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    rows = list(
        db.scalars(
            select(BookNote)
            .where(BookNote.book_id == book_id, BookNote.state != "deleted")
            .order_by(BookNote.scope, BookNote.chapter_index, BookNote.updated_at.desc())
        ).all()
    )
    return [BookNoteOut.model_validate(r) for r in rows]


@router.post("/api/books/{book_id}/notes", response_model=BookNoteOut)
def create_book_note(book_id: UUID, req: BookNoteCreate, db: Session = Depends(get_db)):
    if not db.get(Book, book_id):
        raise HTTPException(status_code=404, detail="Book not found")
    bn = BookNote(
        book_id=book_id,
        scope=req.scope,
        chapter_index=req.chapter_index,
        title=req.title,
        content=req.content,
        note_type=req.note_type,
        origin="user",
        state="active",
    )
    db.add(bn)
    db.commit()
    db.refresh(bn)
    return BookNoteOut.model_validate(bn)


@router.patch("/api/book-notes/{note_id}", response_model=BookNoteOut)
def patch_book_note(note_id: UUID, req: BookNotePatch, db: Session = Depends(get_db)):
    bn = db.get(BookNote, note_id)
    if not bn or bn.state == "deleted":
        raise HTTPException(status_code=404, detail="Book note not found")
    for field in ("title", "content", "note_type", "chapter_index"):
        val = getattr(req, field)
        if val is not None:
            setattr(bn, field, val)
    if bn.origin == "external":
        bn.state = "edited"
    db.commit()
    db.refresh(bn)
    return BookNoteOut.model_validate(bn)


@router.delete("/api/book-notes/{note_id}")
def delete_book_note(note_id: UUID, db: Session = Depends(get_db)):
    bn = db.get(BookNote, note_id)
    if not bn or bn.state == "deleted":
        raise HTTPException(status_code=404, detail="Book note not found")
    # Older databases also label preloaded notes as user-created. Keep only the
    # merge key so a later pack cannot recreate the note.
    bn.state = "deleted"
    bn.content = ""
    bn.book.pack_version += 1
    db.commit()
    return {"deleted": True, "id": str(note_id)}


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
def import_book_ann_json(
    book_id: UUID,
    payload: AnnImportPayload,
    verify_anchors: bool = Query(default=True),
    import_mode: Literal["auto", "restore_backup", "pack_update"] = Query(default="auto"),
    db: Session = Depends(get_db),
):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    stats = verify_and_merge_study_pack(
        db=db,
        book=book,
        payload=payload.model_dump(),
        verify_anchors=verify_anchors,
        origin_for_new="external",
        import_mode=import_mode,
    )
    return MergeStatsOut(**stats)


@router.get("/api/books/{book_id}/calibration-report")
def get_book_calibration_report(
    book_id: UUID,
    chapter_index: int | None = Query(default=None),
    db: Session = Depends(get_db),
):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    return build_book_calibration_report(db, book, chapter_index=chapter_index)


@router.get("/api/profile/lexicon")
def get_personal_lexicon(db: Session = Depends(get_db)):
    return build_personal_lexicon(db)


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
                Annotation.context_sentence.ilike(pattern),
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
