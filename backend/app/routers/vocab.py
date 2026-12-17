from __future__ import annotations

import csv
import io
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse, Response
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Annotation, Book, BookNote, ParagraphNote
from app.schemas import (
    DictionaryOut,
    SrsReviewRequest,
    SrsSummaryOut,
    VocabItemOut,
)

router = APIRouter(tags=["vocab_srs_export"])

VOCAB_CATEGORIES = ("vocab", "idiom", "nuance")
SENTENCE_CATEGORIES = ("syntax", "rhetoric", "key_point", "clause_box")

_DICT_MEM_CACHE: dict[str, dict[str, Any]] = {}


def _dict_cache_path() -> Path:
    return settings.data_dir / "dict_cache.json"


def _load_dict_disk_cache() -> dict[str, dict[str, Any]]:
    path = _dict_cache_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def _save_dict_disk_cache(cache: dict[str, dict[str, Any]]) -> None:
    try:
        path = _dict_cache_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _ann_to_vocab_out(ann: Annotation, book_title: str) -> VocabItemOut:
    data = VocabItemOut.model_validate(ann)
    data.book_title = book_title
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
        book_id=book_id,
        tag=tag,
        mastery=mastery,
        starred_only=starred_only,
        due_only=due_only,
        q=q,
    )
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
def get_srs_summary(book_id: UUID | None = None, db: Session = Depends(get_db)):
    stmt = select(Annotation).where(
        Annotation.state != "deleted",
        Annotation.category_key.in_(VOCAB_CATEGORIES),
    )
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


@router.get("/api/srs/queue", response_model=list[VocabItemOut])
def get_srs_queue(
    book_id: UUID | None = None,
    limit: int = Query(30, ge=1, le=200),
    include_all: bool = False,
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
                .where(BookNote.book_id == book.id)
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


@router.get("/api/dictionary/{word}", response_model=DictionaryOut)
async def lookup_dictionary(word: str):
    clean = re.sub(r"^[^A-Za-z]+|[^A-Za-z'-]+$", "", word.strip()).lower()
    if not clean or " " in clean:
        raw = word.strip()
        return DictionaryOut(
            word=raw,
            mw_url=f"https://www.merriam-webster.com/dictionary/{quote(raw)}",
            source="merriam-webster-link",
        )

    mw_url = f"https://www.merriam-webster.com/dictionary/{quote(clean)}"

    if not _DICT_MEM_CACHE:
        _DICT_MEM_CACHE.update(_load_dict_disk_cache())

    if clean in _DICT_MEM_CACHE:
        cached = _DICT_MEM_CACHE[clean]
        return DictionaryOut(
            word=clean,
            phonetic=cached.get("phonetic", ""),
            audio_url=cached.get("audio_url", ""),
            meanings=cached.get("meanings", []),
            mw_url=mw_url,
            source="cache",
        )

    try:
        async with httpx.AsyncClient(timeout=4.5) as client:
            resp = await client.get(f"https://api.dictionaryapi.dev/api/v2/entries/en/{quote(clean)}")
        if resp.status_code == 200:
            payload = resp.json()
            if isinstance(payload, list) and payload:
                entry = payload[0]
                phonetic = entry.get("phonetic") or ""
                audio_url = ""
                for ph in entry.get("phonetics", []):
                    if not phonetic and ph.get("text"):
                        phonetic = ph["text"]
                    if not audio_url and ph.get("audio"):
                        audio_url = ph["audio"]
                meanings: list[dict[str, Any]] = []
                for m in entry.get("meanings", [])[:3]:
                    defs = [
                        {
                            "definition": d.get("definition", ""),
                            "example": d.get("example", ""),
                        }
                        for d in m.get("definitions", [])[:2]
                        if d.get("definition")
                    ]
                    if defs:
                        meanings.append(
                            {
                                "partOfSpeech": m.get("partOfSpeech", ""),
                                "definitions": defs,
                            }
                        )
                record = {
                    "phonetic": phonetic,
                    "audio_url": audio_url,
                    "meanings": meanings,
                }
                _DICT_MEM_CACHE[clean] = record
                _save_dict_disk_cache(_DICT_MEM_CACHE)
                return DictionaryOut(
                    word=clean,
                    phonetic=phonetic,
                    audio_url=audio_url,
                    meanings=meanings,
                    mw_url=mw_url,
                    source="dictionaryapi",
                )
    except Exception:
        pass

    return DictionaryOut(
        word=clean,
        mw_url=mw_url,
        source="fallback",
    )
