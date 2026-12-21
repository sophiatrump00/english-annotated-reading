from __future__ import annotations

import json
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Annotation, Book, DEFAULT_PREFERENCES, Link, default_preferences_for_mode
from app.pipeline.epub_compiler import BASE_CSS, compile_canonical_epub3, extract_chapters_from_epub
from app.pipeline.generator import generate_study_pack_for_chapters
from app.pipeline.ingest import ingest_epub, ingest_pdf, ingest_txt_or_md, ingest_url
from app.schemas import BookOut, BookPatch, FromTextRequest, FromUrlRequest, GenerateRequest
from app.services.merge_service import smart_merge_study_pack, verify_and_merge_study_pack

router = APIRouter(prefix="/api/books", tags=["books"])


def _book_to_out(db: Session, book: Book) -> BookOut:
    ann_count = (
        db.scalar(
            select(func.count())
            .select_from(Annotation)
            .where(Annotation.book_id == book.id, Annotation.state != "deleted")
        )
        or 0
    )
    link_count = (
        db.scalar(
            select(func.count())
            .select_from(Link)
            .where(Link.book_id == book.id, Link.state != "deleted")
        )
        or 0
    )
    starred_count = (
        db.scalar(
            select(func.count())
            .select_from(Annotation)
            .where(
                Annotation.book_id == book.id,
                Annotation.state != "deleted",
                Annotation.starred.is_(True),
            )
        )
        or 0
    )
    vocab_cats = ("vocab", "idiom", "nuance")
    vocab_count = (
        db.scalar(
            select(func.count())
            .select_from(Annotation)
            .where(
                Annotation.book_id == book.id,
                Annotation.state != "deleted",
                Annotation.category_key.in_(vocab_cats),
            )
        )
        or 0
    )
    mastered_count = (
        db.scalar(
            select(func.count())
            .select_from(Annotation)
            .where(
                Annotation.book_id == book.id,
                Annotation.state != "deleted",
                Annotation.category_key.in_(vocab_cats),
                Annotation.mastery_level >= 3,
            )
        )
        or 0
    )
    now = datetime.now(timezone.utc)
    due_review_count = (
        db.scalar(
            select(func.count())
            .select_from(Annotation)
            .where(
                Annotation.book_id == book.id,
                Annotation.state != "deleted",
                Annotation.category_key.in_(vocab_cats),
                Annotation.in_personal_review.is_(True),
                or_(Annotation.next_review_at.is_(None), Annotation.next_review_at <= now),
            )
        )
        or 0
    )
    return BookOut(
        id=book.id,
        title=book.title,
        author=book.author,
        source_type=book.source_type,
        generation_mode=book.generation_mode,
        content_fingerprint=book.content_fingerprint,
        pack_version=book.pack_version or 1,
        reading_progress=book.reading_progress or {},
        preferences={**DEFAULT_PREFERENCES, **(book.preferences or {})},
        status=book.status,
        created_at=book.created_at,
        annotation_count=ann_count,
        link_count=link_count,
        starred_count=starred_count,
        vocab_count=vocab_count,
        mastered_count=mastered_count,
        due_review_count=due_review_count,
    )


def _persist_parsed_book(
    db: Session,
    parsed_doc,
    generation_mode: str,
    title_override: str | None = None,
    auto_generate: bool = True,
    llm_provider: str | None = None,
    study_pack: dict[str, Any] | None = None,
) -> tuple[Book, dict]:
    book_id = uuid.uuid4()
    epub_path = settings.epubs_dir / f"{book_id}.epub"
    _, fingerprint = compile_canonical_epub3(parsed_doc, epub_path)

    book = Book(
        id=book_id,
        title=(title_override or "").strip() or parsed_doc.title,
        author=parsed_doc.author,
        source_type=parsed_doc.source_type,
        generation_mode=generation_mode,
        epub_path=str(epub_path),
        content_fingerprint=fingerprint,
        pack_version=1,
        reading_progress={},
        preferences=default_preferences_for_mode(generation_mode),
        status="ready",
    )
    db.add(book)
    db.commit()
    db.refresh(book)

    gen_stats: dict = {}
    if study_pack is not None:
        gen_stats = verify_and_merge_study_pack(
            db=db,
            book=book,
            payload=study_pack,
            verify_anchors=True,
            origin_for_new="external",
            import_mode="auto",
        )
    elif auto_generate:
        chapters = extract_chapters_from_epub(epub_path)
        pack = generate_study_pack_for_chapters(chapters, generation_mode, provider_override=llm_provider)
        gen_stats = smart_merge_study_pack(db, book.id, pack, origin_for_new="external")

    return book, gen_stats


@router.get("", response_model=list[BookOut])
def list_books(db: Session = Depends(get_db)):
    books = list(db.scalars(select(Book).order_by(Book.created_at.desc())).all())
    return [_book_to_out(db, b) for b in books]


@router.get("/{book_id}", response_model=BookOut)
def get_book(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    return _book_to_out(db, book)


@router.post("/upload")
async def upload_book(
    file: UploadFile = File(...),
    title: Annotated[str | None, Form()] = None,
    generation_mode: Annotated[str, Form()] = "article",
    pdf_engine: Annotated[str | None, Form()] = None,
    auto_generate: Annotated[bool, Form()] = True,
    llm_provider: Annotated[str | None, Form()] = None,
    ann_file: UploadFile | None = File(None),
    db: Session = Depends(get_db),
):
    filename = file.filename or "upload.txt"
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    ann_payload: dict[str, Any] | None = None
    if ann_file is not None:
        ann_raw = await ann_file.read()
        if ann_raw:
            try:
                parsed_ann = json.loads(ann_raw.decode("utf-8"))
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid .ann.json file: {exc}") from exc
            if not isinstance(parsed_ann, dict):
                raise HTTPException(status_code=400, detail="Invalid .ann.json file: JSON root must be an object")
            ann_payload = parsed_ann

    ext = Path(filename).suffix.lower()
    if ext in {".txt", ".md", ".markdown"}:
        parsed = ingest_txt_or_md(raw, filename)
    elif ext == ".pdf":
        parsed = ingest_pdf(raw, filename, engine=pdf_engine or settings.pdf_engine)
    elif ext == ".epub":
        parsed = ingest_epub(raw, filename)
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext}")

    mode = "novel" if generation_mode == "novel" else "article"
    book, stats = _persist_parsed_book(
        db=db,
        parsed_doc=parsed,
        generation_mode=mode,
        title_override=title,
        auto_generate=False if ann_payload is not None else auto_generate,
        llm_provider=llm_provider,
        study_pack=ann_payload,
    )
    return {"book": _book_to_out(db, book), "generation": stats}


@router.post("/from-url")
def create_book_from_url(req: FromUrlRequest, db: Session = Depends(get_db)):
    try:
        parsed = ingest_url(req.url, title_override=req.title)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"URL ingestion failed: {exc}") from exc

    book, stats = _persist_parsed_book(
        db=db,
        parsed_doc=parsed,
        generation_mode=req.generation_mode,
        title_override=req.title,
        auto_generate=req.auto_generate,
        llm_provider=req.llm_provider,
    )
    return {"book": _book_to_out(db, book), "generation": stats}


@router.post("/from-text")
def create_book_from_text(req: FromTextRequest, db: Session = Depends(get_db)):
    clean_text = (req.text or "").strip()
    if not clean_text:
        raise HTTPException(status_code=400, detail="Text content cannot be empty")
    clean_title = (req.title or "").strip() or "Untitled Reading"
    parsed = ingest_txt_or_md(clean_text.encode("utf-8"), f"{clean_title}.md", source_type="txt")
    parsed.title = clean_title
    if req.author.strip():
        parsed.author = req.author.strip()

    mode = "novel" if req.generation_mode == "novel" else "article"
    book, stats = _persist_parsed_book(
        db=db,
        parsed_doc=parsed,
        generation_mode=mode,
        title_override=clean_title,
        auto_generate=False if req.study_pack is not None else req.auto_generate,
        llm_provider=req.llm_provider,
        study_pack=req.study_pack,
    )
    return {"book": _book_to_out(db, book), "generation": stats}


@router.post("/seed-samples")
def seed_samples(db: Session = Depends(get_db)):
    """Seed built-in sample novel & article cleanly if not already in the library."""
    sample_candidates = [
        ("novel_lighthouse.txt", "novel"),
        ("article_urban_microclimates.md", "article"),
        ("sample_essay.pdf", "article"),
    ]
    base_dir = settings.samples_dir
    if not base_dir.exists():
        # Local dev fallback relative to repo root
        repo_samples = Path(__file__).resolve().parents[3] / "samples"
        if repo_samples.exists():
            base_dir = repo_samples

    seeded: list[BookOut] = []
    existing_fps = set(db.scalars(select(Book.content_fingerprint)).all())

    for fname, mode in sample_candidates:
        path = base_dir / fname
        if not path.is_file():
            continue
        raw = path.read_bytes()
        if fname.endswith(".pdf"):
            parsed = ingest_pdf(raw, fname, engine=settings.pdf_engine)
        else:
            parsed = ingest_txt_or_md(raw, fname)
        from app.pipeline.epub_compiler import compute_document_fingerprint

        fp = compute_document_fingerprint(parsed.chapters)
        if fp in existing_fps:
            continue
        book, _ = _persist_parsed_book(
            db=db,
            parsed_doc=parsed,
            generation_mode=mode,
            auto_generate=True,
        )
        existing_fps.add(fp)
        seeded.append(_book_to_out(db, book))

    return {"seeded_count": len(seeded), "books": seeded}


@router.post("/{book_id}/generate")
def regenerate_study_pack(book_id: UUID, req: GenerateRequest, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    epub_path = Path(book.epub_path)
    if not epub_path.is_file():
        raise HTTPException(status_code=404, detail="EPUB file missing on disk")

    mode = req.generation_mode or book.generation_mode
    if req.generation_mode:
        book.generation_mode = req.generation_mode
        db.commit()

    chapters = extract_chapters_from_epub(epub_path)
    pack = generate_study_pack_for_chapters(chapters, mode, provider_override=req.llm_provider)
    stats = smart_merge_study_pack(db, book.id, pack, origin_for_new="external")
    return {"book_id": str(book.id), "generation": stats}


@router.patch("/{book_id}", response_model=BookOut)
def patch_book(book_id: UUID, patch: BookPatch, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")

    if patch.title is not None:
        book.title = patch.title
    if patch.author is not None:
        book.author = patch.author
    if patch.generation_mode is not None:
        book.generation_mode = patch.generation_mode
    if patch.reading_progress is not None:
        merged_prog = dict(book.reading_progress or {})
        merged_prog.update(patch.reading_progress)
        book.reading_progress = merged_prog
    if patch.preferences is not None:
        merged_pref = {**DEFAULT_PREFERENCES, **(book.preferences or {})}
        merged_pref.update(patch.preferences)
        book.preferences = merged_pref

    db.commit()
    db.refresh(book)
    return _book_to_out(db, book)


@router.delete("/{book_id}")
def delete_book(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    epub_path = Path(book.epub_path)
    db.delete(book)
    db.commit()
    if epub_path.is_file():
        epub_path.unlink(missing_ok=True)
    return {"deleted": True, "id": str(book_id)}


@router.get("/{book_id}/epub")
def download_book_epub(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    epub_path = Path(book.epub_path)
    if not epub_path.is_file():
        raise HTTPException(status_code=404, detail="EPUB file not found")
    return FileResponse(
        path=epub_path,
        media_type="application/epub+zip",
        filename=f"{book.id}.epub",
    )


@router.get("/{book_id}/reader/chapters/{index}")
def reader_chapter(book_id: UUID, index: int, db: Session = Depends(get_db)):
    # Only serve chapter markup generated by our compiler. Original uploaded
    # EPUBs use Foliate's resource loader and never get served as site HTML.
    book = db.get(Book, book_id)
    if not book or book.source_type not in {"md", "txt", "pdf", "url"} or index < 0:
        raise HTTPException(status_code=404, detail="Chapter not found")
    try:
        with zipfile.ZipFile(book.epub_path) as archive:
            chapter = archive.read(f"OEBPS/chapters/ch{index + 1:02d}.xhtml")
    except (KeyError, FileNotFoundError, zipfile.BadZipFile):
        raise HTTPException(status_code=404, detail="Chapter not found")
    chapter = chapter.replace(
        b'<link rel="stylesheet" type="text/css" href="../styles/base.css" />',
        f"<style>{BASE_CSS}</style>".encode(),
    )
    return Response(chapter, media_type="text/html; charset=utf-8", headers={
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    })


@router.get("/{book_id}/chapters")
def get_book_chapters(book_id: UUID, db: Session = Depends(get_db)):
    book = db.get(Book, book_id)
    if not book:
        raise HTTPException(status_code=404, detail="Book not found")
    epub_path = Path(book.epub_path)
    if not epub_path.is_file():
        raise HTTPException(status_code=404, detail="EPUB file not found")
    chapters = extract_chapters_from_epub(epub_path)
    return {
        "book_id": str(book.id),
        "chapters": [
            {
                "index": c.index,
                "title": c.title,
                "paragraphs": [{"pid": p.pid, "tag": p.tag, "text": p.text} for p in c.paragraphs],
            }
            for c in chapters
        ],
    }
