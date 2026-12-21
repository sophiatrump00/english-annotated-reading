from __future__ import annotations

import csv
import hashlib
import io
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import PlainTextResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Annotation, Book, BookNote, ParagraphNote
from app.schemas import (
    AdoptLegacySrsRequest,
    DictionaryLookupRequest,
    DictionaryOut,
    ReadingMarkOut,
    SrsReviewRequest,
    SrsSummaryOut,
    VocabHighlightsOut,
    VocabItemOut,
)
from app.services.reading_marks import word_forms
from app.services.dictionary_service import (
    _generate_ai_context_explanation,
    build_external_links,
    clean_term,
    find_context_match_in_db,
    is_long_sentence,
    lookup_word_online,
    normalize_etymology,
    normalize_morphology,
    normalize_word_family,
)

router = APIRouter(tags=["vocab_srs_export"])

VOCAB_CATEGORIES = ("vocab", "idiom", "nuance")
SENTENCE_CATEGORIES = ("syntax", "rhetoric", "key_point", "clause_box")


def _normalize_term_key(term: str) -> str:
    return re.sub(r"^[^a-z0-9]+|[^a-z0-9]+$", "", (term or "").strip().lower())


def _ann_to_vocab_out(ann: Annotation, book_title: str) -> VocabItemOut:
    data = VocabItemOut.model_validate(ann)
    data.book_title = book_title
    data.has_preset = bool(ann.preset_snapshot)
    return data


def _make_cloze(sentence: str, exact: str) -> str:
    if not sentence:
        return f"{{{{c1::{exact}}}}}"
    pattern = re.compile(re.escape(exact), re.IGNORECASE)
    if pattern.search(sentence):
        return pattern.sub(lambda m: f"{{{{c1::{m.group(0)}}}}}", sentence, count=1)
    return sentence


def _query_vocab_rows(
    db: Session,
    *,
    tab: str = "all",
    scope: str = "all",
    book_id: UUID | None = None,
    tag: str | None = None,
    mastery: int | None = None,
    starred_only: bool = False,
    due_only: bool = False,
    q: str | None = None,
) -> list[tuple[Annotation, str]]:
    stmt = (
        select(Annotation, Book.title)
        .join(Book, Annotation.book_id == Book.id)
        .where(Annotation.state != "deleted")
        .order_by(Annotation.updated_at.desc())
    )
    if tab == "vocab":
        stmt = stmt.where(Annotation.category_key.in_(VOCAB_CATEGORIES))
    elif tab == "sentences":
        stmt = stmt.where(Annotation.category_key.in_(SENTENCE_CATEGORIES))

    if scope == "personal":
        stmt = stmt.where(Annotation.in_personal_review.is_(True))

    if book_id is not None:
        stmt = stmt.where(Annotation.book_id == book_id)
    if mastery is not None:
        stmt = stmt.where(Annotation.mastery_level == mastery)
    if starred_only:
        stmt = stmt.where(Annotation.starred.is_(True))
    if due_only:
        now = datetime.now(timezone.utc)
        stmt = stmt.where(or_(Annotation.next_review_at.is_(None), Annotation.next_review_at <= now))
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Annotation.exact.ilike(pattern),
                Annotation.short_gloss.ilike(pattern),
                Annotation.note.ilike(pattern),
                Annotation.sentence_zh.ilike(pattern),
                Annotation.context_sentence.ilike(pattern),
            )
        )

    rows = db.execute(stmt).all()
    if tag and tag.strip():
        clean_tag = tag.strip().lstrip("#").lower()
        rows = [
            (ann, title)
            for ann, title in rows
            if any(str(t).lstrip("#").lower() == clean_tag for t in (ann.tags or []))
        ]
    return list(rows)


@router.get("/api/vocab", response_model=list[VocabItemOut])
def list_vocab(
    tab: str = Query("all"),
    scope: Literal["personal", "all"] = Query("all"),
    book_id: UUID | None = None,
    tag: str | None = None,
    mastery: int | None = None,
    starred_only: bool = False,
    due_only: bool = False,
    q: str | None = None,
    db: Session = Depends(get_db),
):
    rows = _query_vocab_rows(
        db,
        tab=tab,
        scope=scope,
        book_id=book_id,
        tag=tag,
        mastery=mastery,
        starred_only=starred_only,
        due_only=due_only,
        q=q,
    )
    return [_ann_to_vocab_out(ann, title) for ann, title in rows]


def _mark_filters(book_id: UUID | None):
    scope = Annotation.sync_scope == "global"
    if book_id is not None:
        scope = or_(scope, Annotation.book_id == book_id)
    return (
        scope,
        Annotation.state != "deleted",
        or_(
            Annotation.origin == "user",
            Annotation.in_personal_review.is_(True),
            Annotation.starred.is_(True),
            Annotation.mastery_level >= 3,
        ),
    )


@router.get("/api/vocab/highlights", response_model=VocabHighlightsOut)
def get_vocab_highlights(
    request: Request,
    response: Response,
    book_id: UUID | None = None,
    db: Session = Depends(get_db),
):
    """Reading index only. Fetch the notes of matching IDs on demand."""
    rows = db.execute(
        select(
            Annotation.id, Annotation.book_id, Annotation.exact, Annotation.category_key, Annotation.style,
            Annotation.mastery_level, Annotation.updated_at, Annotation.origin, Annotation.starred,
        ).where(*_mark_filters(book_id)).order_by(Annotation.id)
    ).all()
    terms: dict[str, int] = {}
    mastered: set[str] = set()
    marks = []
    expand = settings.match_word_forms == "true"
    digest = hashlib.sha256(f"{book_id}:{expand}".encode())
    for row in rows:
        digest.update(f"{row.id}:{row.updated_at}".encode())
        level = row.mastery_level
        marks.append(ReadingMarkOut(
            id=row.id, exact=row.exact, level=level,
            category_key=row.category_key, style=row.style,
            # Only review-only presets from other books use the optional light-reading toggle.
            personal=row.origin == "user" or row.starred or row.book_id == book_id,
            forms=list(word_forms(row.exact.strip().lower())) if expand else [],
        ))
        key = _normalize_term_key(row.exact)
        if not key or row.category_key not in VOCAB_CATEGORIES:
            continue
        if level >= 3:
            mastered.add(key)
        else:
            terms[key] = max(terms.get(key, 0), level)

    # A mastered sense must not suppress a second sense still being learned.
    mastered.difference_update(terms)
    version = digest.hexdigest()[:16]
    etag = f'"{version}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "private, no-cache"
    return VocabHighlightsOut(
        version=version, terms=terms, mastered_terms=sorted(mastered), marks=marks
    )


@router.get("/api/books/{book_id}/reading-marks", response_model=list[VocabItemOut])
def get_reading_marks(
    book_id: UUID,
    ids: list[UUID] = Query(..., min_length=1, max_length=100),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(Annotation, Book.title).join(Book, Book.id == Annotation.book_id)
        .where(*_mark_filters(book_id), Annotation.id.in_(ids))
        .order_by(Annotation.updated_at.desc())
    ).all()
    return [_ann_to_vocab_out(ann, title) for ann, title in rows]


@router.get("/api/vocab/occurrences", response_model=list[VocabItemOut])
def list_term_occurrences(
    term: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    clean = term.strip()
    pattern = f"%{clean}%"
    stmt = (
        select(Annotation, Book.title)
        .join(Book, Annotation.book_id == Book.id)
        .where(
            Annotation.state != "deleted",
            or_(
                Annotation.exact.ilike(clean),
                Annotation.exact.ilike(pattern),
                Annotation.context_sentence.ilike(pattern),
            ),
        )
        .order_by(Annotation.updated_at.desc())
        .limit(80)
    )
    rows = db.execute(stmt).all()
    return [_ann_to_vocab_out(ann, title) for ann, title in rows]


@router.get("/api/notes")
def list_all_notes(
    book_id: UUID | None = None,
    q: str | None = None,
    db: Session = Depends(get_db),
):
    bn_stmt = (
        select(BookNote, Book.title)
        .join(Book, BookNote.book_id == Book.id)
        .where(BookNote.state != "deleted")
        .order_by(BookNote.updated_at.desc())
    )
    pn_stmt = (
        select(ParagraphNote, Book.title)
        .join(Book, ParagraphNote.book_id == Book.id)
        .where(ParagraphNote.state != "deleted")
        .order_by(ParagraphNote.updated_at.desc())
    )
    if book_id is not None:
        bn_stmt = bn_stmt.where(BookNote.book_id == book_id)
        pn_stmt = pn_stmt.where(ParagraphNote.book_id == book_id)
    if q and q.strip():
        pat = f"%{q.strip()}%"
        bn_stmt = bn_stmt.where(or_(BookNote.title.ilike(pat), BookNote.content.ilike(pat)))
        pn_stmt = pn_stmt.where(or_(ParagraphNote.summary_zh.ilike(pat), ParagraphNote.note.ilike(pat)))

    book_notes = [
        {
            "id": str(bn.id),
            "book_id": str(bn.book_id),
            "book_title": title,
            "scope": bn.scope,
            "chapter_index": bn.chapter_index,
            "title": bn.title,
            "content": bn.content,
            "note_type": bn.note_type,
            "updated_at": bn.updated_at.isoformat(),
        }
        for bn, title in db.execute(bn_stmt).all()
    ]
    paragraph_notes = [
        {
            "id": str(pn.id),
            "book_id": str(pn.book_id),
            "book_title": title,
            "chapter_index": pn.chapter_index,
            "paragraph_id": pn.paragraph_id,
            "summary_zh": pn.summary_zh,
            "note": pn.note,
            "tags": pn.tags or [],
            "updated_at": pn.updated_at.isoformat(),
        }
        for pn, title in db.execute(pn_stmt).all()
    ]
    return {"book_notes": book_notes, "paragraph_notes": paragraph_notes}


@router.get("/api/srs/summary", response_model=SrsSummaryOut)
def get_srs_summary(
    book_id: UUID | None = None,
    include_untracked: bool = False,
    db: Session = Depends(get_db),
):
    stmt = select(Annotation).where(
        Annotation.state != "deleted",
        Annotation.category_key.in_(VOCAB_CATEGORIES),
    )
    if not include_untracked:
        stmt = stmt.where(Annotation.in_personal_review.is_(True))
    if book_id is not None:
        stmt = stmt.where(Annotation.book_id == book_id)
    items = list(db.scalars(stmt).all())
    now = datetime.now(timezone.utc)
    due = 0
    mastered = 0
    learning = 0
    new_cnt = 0
    for item in items:
        next_rev = item.next_review_at
        if next_rev is not None and next_rev.tzinfo is None:
            next_rev = next_rev.replace(tzinfo=timezone.utc)
        if next_rev is None or next_rev <= now:
            due += 1
        if item.mastery_level >= 3:
            mastered += 1
        elif item.review_count > 0:
            learning += 1
        else:
            new_cnt += 1
    return SrsSummaryOut(
        due_count=due,
        total_vocab=len(items),
        mastered_count=mastered,
        learning_count=learning,
        new_count=new_cnt,
    )


@router.get("/api/srs/migration-preview")
def get_srs_migration_preview(db: Session = Depends(get_db)):
    rows = list(
        db.scalars(
            select(Annotation).where(
                Annotation.state != "deleted",
                Annotation.category_key.in_(VOCAB_CATEGORIES),
            )
        ).all()
    )
    personal_count = sum(1 for a in rows if a.in_personal_review)
    untracked_external = sum(1 for a in rows if not a.in_personal_review and a.origin == "external")
    preserved_history = sum(
        1 for a in rows if a.review_count > 0 or a.mastery_level > 0 or a.origin == "user" or a.starred
    )
    return {
        "total_vocab_annotations": len(rows),
        "in_personal_review": personal_count,
        "untracked_external": untracked_external,
        "preserved_history_count": preserved_history,
    }


@router.post("/api/srs/adopt-legacy")
def adopt_legacy_srs(req: AdoptLegacySrsRequest, db: Session = Depends(get_db)):
    updated = 0
    if req.adopt_all_untracked:
        rows = list(
            db.scalars(
                select(Annotation).where(
                    Annotation.state != "deleted",
                    Annotation.category_key.in_(VOCAB_CATEGORIES),
                    Annotation.in_personal_review.is_(False),
                )
            ).all()
        )
        for a in rows:
            a.in_personal_review = True
            updated += 1
    else:
        for aid in req.annotation_ids:
            ann = db.get(Annotation, aid)
            if ann and ann.state != "deleted" and not ann.in_personal_review:
                ann.in_personal_review = True
                updated += 1
    if updated:
        db.commit()
    return {"adopted": updated}


@router.get("/api/srs/queue", response_model=list[VocabItemOut])
def get_srs_queue(
    book_id: UUID | None = None,
    limit: int = Query(30, ge=1, le=200),
    include_all: bool = False,
    include_untracked: bool = False,
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    stmt = (
        select(Annotation, Book.title)
        .join(Book, Annotation.book_id == Book.id)
        .where(
            Annotation.state != "deleted",
            Annotation.category_key.in_(VOCAB_CATEGORIES),
        )
    )
    if not include_untracked:
        stmt = stmt.where(Annotation.in_personal_review.is_(True))
    if book_id is not None:
        stmt = stmt.where(Annotation.book_id == book_id)
    if not include_all:
        stmt = stmt.where(
            or_(Annotation.next_review_at.is_(None), Annotation.next_review_at <= now)
        )
    stmt = stmt.order_by(
        Annotation.mastery_level.asc(),
        Annotation.starred.desc(),
        Annotation.next_review_at.asc().nullsfirst(),
        Annotation.updated_at.asc(),
    ).limit(limit)
    rows = db.execute(stmt).all()
    return [_ann_to_vocab_out(ann, title) for ann, title in rows]


@router.post("/api/srs/review/{ann_id}", response_model=VocabItemOut)
def submit_srs_review(ann_id: UUID, req: SrsReviewRequest, db: Session = Depends(get_db)):
    ann = db.get(Annotation, ann_id)
    if not ann or ann.state == "deleted":
        raise HTTPException(status_code=404, detail="Annotation not found")
    book = db.get(Book, ann.book_id)
    book_title = book.title if book else ""

    # Lightweight SM-2 mapping:
    # 1 = Forgot (Again), 2 = Hard (Fuzzy), 3 = Good (Know), 4 = Easy (Mastered)
    rating = req.rating
    now = datetime.now(timezone.utc)
    ef = float(ann.ease_factor or 2.5)
    interval = int(ann.interval_days or 0)
    reviews = int(ann.review_count or 0)

    if rating == 1:
        ann.mastery_level = 0
        ann.interval_days = 0
        ann.ease_factor = max(1.3, ef - 0.2)
        ann.next_review_at = now + timedelta(minutes=10)
    elif rating == 2:
        ann.mastery_level = 1
        ann.interval_days = 1
        ann.ease_factor = max(1.3, ef - 0.15)
        ann.next_review_at = now + timedelta(days=1)
    elif rating == 3:
        if reviews == 0 or interval <= 0:
            next_iv = 1
        elif reviews == 1 or interval == 1:
            next_iv = 6
        else:
            next_iv = max(2, int(round(interval * ef)))
        ann.mastery_level = min(3, max(2, ann.mastery_level + 1))
        ann.interval_days = next_iv
        ann.ease_factor = max(1.3, ef)
        ann.next_review_at = now + timedelta(days=next_iv)
    else:  # rating == 4 (Mastered)
        next_iv = 4 if interval <= 0 else max(4, int(round(interval * ef * 1.3)))
        ann.mastery_level = 3
        ann.interval_days = next_iv
        ann.ease_factor = min(3.0, ef + 0.15)
        ann.next_review_at = now + timedelta(days=next_iv)

    ann.in_personal_review = True
    ann.review_count = reviews + 1
    db.commit()
    db.refresh(ann)
    return _ann_to_vocab_out(ann, book_title)


@router.get("/api/export/anki")
def export_anki(
    book_id: UUID | None = None,
    format: str = Query("tsv", pattern="^(tsv|csv)$"),
    starred_only: bool = False,
    db: Session = Depends(get_db),
):
    rows = _query_vocab_rows(db, tab="all", book_id=book_id, starred_only=starred_only)
    buf = io.StringIO()
    delim = "\t" if format == "tsv" else ","
    writer = csv.writer(buf, delimiter=delim, quoting=csv.QUOTE_MINIMAL)
    if format == "csv":
        writer.writerow(
            [
                "Term",
                "Phonetic",
                "Gloss",
                "ContextSentence",
                "ClozeSentence",
                "Translation",
                "MyExample",
                "Note",
                "Tags",
            ]
        )
    for ann, book_title in rows:
        extra = ann.extra_data or {}
        phonetic = str(extra.get("phonetic") or "")
        examples = extra.get("my_examples") or []
        my_ex = " | ".join(str(x) for x in examples if x) if isinstance(examples, list) else str(examples)
        sentence = ann.context_sentence or ""
        cloze = _make_cloze(sentence, ann.exact)
        book_tag = re.sub(r"\s+", "_", book_title.strip())[:32]
        custom_tags = [re.sub(r"\s+", "_", str(t).lstrip("#")) for t in (ann.tags or [])]
        tags_str = " ".join([t for t in [book_tag, ann.category_key, *custom_tags] if t])
        writer.writerow(
            [
                ann.exact,
                phonetic,
                ann.short_gloss,
                sentence,
                cloze,
                ann.sentence_zh,
                my_ex,
                ann.note,
                tags_str,
            ]
        )

    content = ("\ufeff" if format == "csv" else "") + buf.getvalue()
    media = "text/tab-separated-values; charset=utf-8" if format == "tsv" else "text/csv; charset=utf-8"
    return Response(content=content.encode("utf-8"), media_type=media)


@router.get("/api/export/csv")
def export_universal_csv(
    book_id: UUID | None = None,
    starred_only: bool = False,
    db: Session = Depends(get_db),
):
    rows = _query_vocab_rows(db, tab="all", book_id=book_id, starred_only=starred_only)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Word/Phrase",
            "Category",
            "Phonetic",
            "Gloss",
            "Context Sentence",
            "Translation",
            "Note",
            "My Example",
            "Tags",
            "Book",
            "Paragraph",
            "Mastery",
        ]
    )
    for ann, book_title in rows:
        extra = ann.extra_data or {}
        examples = extra.get("my_examples") or []
        my_ex = " | ".join(str(x) for x in examples if x) if isinstance(examples, list) else str(examples)
        writer.writerow(
            [
                ann.exact,
                ann.category_key,
                extra.get("phonetic", ""),
                ann.short_gloss,
                ann.context_sentence,
                ann.sentence_zh,
                ann.note,
                my_ex,
                ", ".join(ann.tags or []),
                book_title,
                ann.paragraph_id,
                ann.mastery_level,
            ]
        )
    content = "\ufeff" + buf.getvalue()
    return Response(content=content.encode("utf-8"), media_type="text/csv; charset=utf-8")


@router.get("/api/export/wordlist.txt")
def export_wordlist_txt(
    book_id: UUID | None = None,
    starred_only: bool = False,
    db: Session = Depends(get_db),
):
    rows = _query_vocab_rows(db, tab="vocab", book_id=book_id, starred_only=starred_only)
    seen: set[str] = set()
    words: list[str] = []
    for ann, _ in rows:
        key = ann.exact.strip()
        if key and key.lower() not in seen:
            seen.add(key.lower())
            words.append(key)
    return PlainTextResponse("\n".join(words) + ("\n" if words else ""), media_type="text/plain; charset=utf-8")


@router.get("/api/export/book-notes.md")
def export_book_study_guide_md(
    book_id: UUID | None = None,
    db: Session = Depends(get_db),
):
    if book_id is not None:
        book = db.get(Book, book_id)
        if not book:
            raise HTTPException(status_code=404, detail="Book not found")
        books = [book]
    else:
        books = list(db.scalars(select(Book).order_by(Book.created_at.desc())).all())

    lines: list[str] = ["# 英语精读讲义与读书笔记\n"]
    for book in books:
        lines.append(f"## {book.title}")
        if book.author:
            lines.append(f"> 作者：{book.author} · 体裁：{book.generation_mode}\n")

        bnotes = list(
            db.scalars(
                select(BookNote)
                .where(BookNote.book_id == book.id, BookNote.state != "deleted")
                .order_by(BookNote.scope, BookNote.chapter_index)
            ).all()
        )
        if bnotes:
            lines.append("### 章节总结与读后复述")
            for bn in bnotes:
                scope_lbl = "全书总结" if bn.scope == "book" else f"第 {(bn.chapter_index or 0) + 1} 章"
                lines.append(f"#### [{scope_lbl} · {bn.note_type}] {bn.title or '未命名笔记'}")
                if bn.content:
                    lines.append(bn.content)
                lines.append("")

        anns = list(
            db.scalars(
                select(Annotation)
                .where(Annotation.book_id == book.id, Annotation.state != "deleted")
                .order_by(Annotation.chapter_index, Annotation.paragraph_id)
            ).all()
        )
        vocab_anns = [a for a in anns if a.category_key in VOCAB_CATEGORIES]
        sent_anns = [a for a in anns if a.category_key in SENTENCE_CATEGORIES]

        if vocab_anns:
            lines.append("### 核心词汇与地道搭配")
            lines.append("| 词条 | 音标 | 释义 | 原句语境 | 仿写/笔记 |")
            lines.append("| :--- | :--- | :--- | :--- | :--- |")
            for a in vocab_anns:
                extra = a.extra_data or {}
                phon = str(extra.get("phonetic") or "").replace("|", "\\|")
                gloss = (a.short_gloss or "").replace("|", "\\|")
                ctx = (a.context_sentence or "").replace("|", "\\|")
                note_txt = (a.note or "").replace("\n", " ").replace("|", "\\|")
                lines.append(f"| **{a.exact.replace('|', '\\|')}** | {phon} | {gloss} | {ctx} | {note_txt} |")
            lines.append("")

        if sent_anns:
            lines.append("### 长难句解析与修辞批注")
            for a in sent_anns:
                lines.append(f"- **{a.exact}** (`{a.category_key}` · {a.paragraph_id})")
                if a.short_gloss:
                    lines.append(f"  - 核心：{a.short_gloss}")
                if a.note:
                    lines.append(f"  - 解析：{a.note}")
                if a.sentence_zh:
                    lines.append(f"  - 译文：{a.sentence_zh}")
            lines.append("")

        pnotes = list(
            db.scalars(
                select(ParagraphNote)
                .where(ParagraphNote.book_id == book.id, ParagraphNote.state != "deleted")
                .order_by(ParagraphNote.chapter_index, ParagraphNote.paragraph_id)
            ).all()
        )
        if pnotes:
            lines.append("### 段落批注与主旨")
            for pn in pnotes:
                lines.append(f"- **[{pn.paragraph_id}]** {pn.summary_zh or ''}")
                if pn.note:
                    lines.append(f"  - {pn.note}")
            lines.append("")

    return PlainTextResponse("\n".join(lines), media_type="text/markdown; charset=utf-8")


@router.post("/api/dictionary/lookup", response_model=DictionaryOut)
async def lookup_dictionary_v2(req: DictionaryLookupRequest, db: Session = Depends(get_db)):
    raw = (req.term or "").strip()
    if not raw or is_long_sentence(raw):
        return DictionaryOut(
            word=raw,
            mw_url="",
            external_links={},
            source="skipped",
            skipped=True,
            reason="sentence_too_long",
            error_message="选段较长，不发起整句词典查询。",
        )

    sentence_match, enclosing_phrase = find_context_match_in_db(
        db,
        term=raw,
        book_id=req.book_id,
        chapter_index=req.chapter_index,
        paragraph_id=req.paragraph_id,
        annotation_id=req.annotation_id,
        prefix=req.prefix,
        suffix=req.suffix,
        context_sentence=req.context_sentence,
    )

    online_modules = [m for m in (req.modules or ["zh", "en"]) if m != "ai_context"]
    online = await lookup_word_online(raw, modules=online_modules)

    # Check if annotation already carries curated morphology/etymology/word_family
    extra = (sentence_match or {}).get("extra_data") or {}
    morph = normalize_morphology(extra.get("morphology")) or normalize_morphology(online.get("morphology"))
    etym = normalize_etymology(extra.get("etymology")) or normalize_etymology(online.get("etymology"))
    wf = normalize_word_family(extra.get("word_family")) or normalize_word_family(online.get("word_family"))

    # Optional explicit AI context explanation (only when requested in modules)
    ai_expl = None
    pstatus = dict(online.get("provider_status") or {})
    if "ai_context" in (req.modules or []):
        ai_expl, ai_st = _generate_ai_context_explanation(raw, req.context_sentence or "")
        pstatus["ai_context"] = ai_st

    # Strip raw extra_data from sentence_match response so response stays compact
    clean_sm = None
    if sentence_match:
        clean_sm = {k: v for k, v in sentence_match.items() if k != "extra_data"}

    return DictionaryOut(
        word=online.get("word") or clean_term(raw) or raw,
        lemma=online.get("lemma") or clean_term(raw).lower(),
        phonetic=online.get("phonetic") or str(extra.get("phonetic") or ""),
        audio_url=online.get("audio_url") or "",
        meanings=online.get("meanings") or [],
        zh_glosses=online.get("zh_glosses") or [],
        mw_url=online.get("mw_url") or "",
        external_links=online.get("external_links") or build_external_links(raw),
        source=online.get("source") or "fallback",
        skipped=bool(online.get("skipped")),
        reason=online.get("reason") or "",
        sentence_match=clean_sm,
        enclosing_phrase=enclosing_phrase,
        inflection_note=online.get("inflection_note") or "",
        ai_explanation=ai_expl,
        morphology=morph,
        etymology=etym,
        word_family=wf,
        provider_status=pstatus,
        error_message=online.get("error_message") or "",
    )


@router.get("/api/dictionary/{word}", response_model=DictionaryOut)
async def lookup_dictionary(word: str):
    raw = (word or "").strip()
    if not raw or is_long_sentence(raw):
        return DictionaryOut(
            word=raw,
            mw_url="",
            external_links={},
            source="skipped",
            skipped=True,
            reason="sentence_too_long",
            error_message="选段较长，不发起整句词典查询。",
        )
    online = await lookup_word_online(raw, modules=["zh", "en"])
    return DictionaryOut(
        word=online.get("word") or raw,
        lemma=online.get("lemma") or "",
        phonetic=online.get("phonetic") or "",
        audio_url=online.get("audio_url") or "",
        meanings=online.get("meanings") or [],
        zh_glosses=online.get("zh_glosses") or [],
        mw_url=online.get("mw_url") or "",
        external_links=online.get("external_links") or build_external_links(raw),
        source=online.get("source") or "fallback",
        inflection_note=online.get("inflection_note") or "",
        provider_status=online.get("provider_status") or {},
        error_message=online.get("error_message") or "",
    )
