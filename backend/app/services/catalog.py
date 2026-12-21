"""Import whole books with their verified annotations in one transaction per book."""
from __future__ import annotations

import logging
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models import Book, CatalogImport, default_preferences_for_mode
from app.pipeline.anchor_verifier import verify_annotations_and_links
from app.pipeline.epub_compiler import compile_canonical_epub3, compute_document_fingerprint
from app.pipeline.ingest import ingest_txt_or_md
from app.schemas import AnnImportPayload
from app.services.catalog_sources import Source, discover
from app.services.merge_service import smart_merge_study_pack

log = logging.getLogger(__name__)


def inspect_source(db: Session, source: Source, *, automatic=False, selected=False) -> dict:
    raw = source.text.read_bytes()
    if not raw.strip():
        raise ValueError("正文为空")
    doc = ingest_txt_or_md(raw, Path(source.key).name)
    fp = compute_document_fingerprint(doc.chapters)
    pack = AnnImportPayload.model_validate_json(source.pack.read_bytes()) if source.pack else AnnImportPayload()
    expected = pack.book_meta.get("content_fingerprint")
    if expected and fp != expected:
        raise ValueError("批注包和正文版本不匹配，已跳过")
    row = db.get(CatalogImport, source.key)
    book = db.scalar(select(Book).where(Book.content_fingerprint == fp).order_by(Book.created_at))
    if book:
        if not Path(book.epub_path).is_file():
            state = "repair"
        elif row and row.book_id == book.id and row.revision == source.revision:
            state = "ready"
        else:
            state = "update"
    elif row and db.get(Book, row.book_id) is None:
        state = "removed"
    elif row or db.scalar(select(Book.id).where(Book.title == doc.title)):
        state = "edition"
    else:
        state = "new"
    item = dict(key=source.key, origin=source.origin, title=doc.title, author=doc.author,
                chapters=len(doc.chapters), annotations=len(pack.annotations), state=state)
    if state == "ready" or not (selected or (automatic and state in {"new", "repair", "update"})):
        return item

    verified = verify_annotations_and_links(doc.chapters, pack.annotations, pack.links)
    if verified.dropped_count:
        raise ValueError(f"{verified.dropped_count} 条批注或连线无法定位，未写入")
    pids = {(ch.index, p.pid) for ch in doc.chapters for p in ch.paragraphs}
    if any((pn.get("chapter_index", 0), pn.get("paragraph_id")) not in pids for pn in pack.paragraph_notes):
        raise ValueError("段落笔记与正文不匹配，未写入")
    if not book:
        mode = "article" if pack.book_meta.get("generation_mode") == "article" else "novel"
        book_id = uuid.uuid4()
        book = Book(id=book_id, title=doc.title, author=doc.author, source_type=doc.source_type,
                    generation_mode=mode, content_fingerprint=fp,
                    pack_version=1,
                    preferences=default_preferences_for_mode(mode),
                    epub_path=str(settings.epubs_dir / f"{book_id}.epub"))
        db.add(book)
    path = Path(book.epub_path)
    created = False
    try:
        if not path.is_file():
            if path.resolve().parent != settings.epubs_dir.resolve():
                raise ValueError("书籍路径不在本机书库内")
            # Never replace a readable copy. Write a temporary file first.
            tmp = path.with_suffix(f".{uuid.uuid4()}.tmp")
            try:
                compile_canonical_epub3(doc, tmp)
                tmp.replace(path)
                created = True
            finally:
                tmp.unlink(missing_ok=True)
        db.flush()
        if source.pack and not (state == "repair" and row and row.revision == source.revision):
            payload = pack.model_dump()
            payload.update(annotations=verified.annotations, links=verified.links)
            smart_merge_study_pack(db, book.id, payload, commit=False, restore_edits=True, import_mode="auto")
        if not row:
            row = CatalogImport(path=source.key)
            db.add(row)
        row.book_id, row.revision = book.id, source.revision
        db.commit()
    except Exception:
        db.rollback()
        if created:
            path.unlink(missing_ok=True)
        raise
    return {**item, "state": "ready", "action": state}


class Catalog:
    """One nonblocking scan at a time in the single-worker FastAPI service."""
    def __init__(self):
        self._lock = threading.Lock()
        self._last_start = float("-inf")
        self._results = dict(items=[], warnings=[], checked_at=None, changed=0)

    def status(self):
        return {**self._results, "running": self._lock.locked(),
                "repository": settings.catalog_github, "branch": settings.catalog_branch,
                "automatic": settings.catalog_on_start}

    def start(self, action: str, keys: tuple[str, ...] = ()) -> bool:
        if not self._lock.acquire(blocking=False):
            return False
        # A launcher and a new container may both request the same startup check.
        if action == "startup":
            if not settings.catalog_on_start or time.monotonic() - self._last_start < 30:
                self._lock.release()
                return False
            self._last_start = time.monotonic()
        threading.Thread(target=self._run, args=(action, keys), daemon=True, name="book-catalog").start()
        return True

    def _run(self, action: str, keys: tuple[str, ...]):
        warnings, items = [], []
        try:
            sources, warnings = discover(remote=action != "import")
            if set(keys) - {s.key for s in sources}:
                warnings.append("所选文件已变化，请重新检查书目。")
            for source in sources:
                try:
                    with SessionLocal() as db:
                        item = inspect_source(db, source, automatic=action in {"sync", "startup"},
                                              selected=source.key in keys)
                except Exception as exc:
                    log.exception("Book import failed for %s", source.key)
                    error = str(exc)[:150] if type(exc) is ValueError else "无法导入，请检查原文和批注文件"
                    item = dict(key=source.key, title=source.key, origin=source.origin, state="error", error=error)
                    warnings.append(f"{source.key} · {error}")
                items.append(item)
        except Exception:
            log.exception("Catalog scan failed")
            warnings.append("检查失败，请确认 books 目录和数据目录可用。已入库的内容不受影响。")
        finally:
            self._results = dict(items=items, warnings=warnings,
                                 changed=sum("action" in item for item in items),
                                 checked_at=datetime.now(timezone.utc).isoformat())
            self._lock.release()


catalog = Catalog()
