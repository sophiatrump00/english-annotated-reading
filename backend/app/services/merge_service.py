from __future__ import annotations

import copy
import json
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import Annotation, Book, BookNote, CatalogImport, Entity, LegendCategory, Link, ParagraphNote
from app.pipeline.anchor_verifier import verify_annotations_and_links
from app.pipeline.epub_compiler import extract_chapters_from_epub


def extract_preset_fields(short_gloss: str, note: str, extra_data: dict[str, Any] | None) -> dict[str, Any]:
    app = (extra_data or {}).get("appreciation")
    clean_app = None
    if isinstance(app, dict):
        clean_app = {
            "craft_tags": list(app.get("craft_tags") or []),
            "plain_rewrite": str(app.get("plain_rewrite") or ""),
            "why_it_works": str(app.get("why_it_works") or ""),
            "takeaway": str(app.get("takeaway") or ""),
        }
    return {
        "short_gloss": str(short_gloss or ""),
        "note": str(note or ""),
        "appreciation": clean_app,
    }


def _deep_merge_dicts(base: dict[str, Any] | None, patch: dict[str, Any] | None) -> dict[str, Any]:
    merged = copy.deepcopy(base or {})
    if not patch:
        return merged
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = _deep_merge_dicts(merged[k], v)
        else:
            merged[k] = copy.deepcopy(v)
    return merged


def _deep_merge_extra_data(base: dict[str, Any] | None, patch: dict[str, Any] | None) -> dict[str, Any]:
    return _deep_merge_dicts(base, patch)


def _norm_anchor_text(text: str | None) -> str:
    s = (text or "").replace("\u2018", "'").replace("\u2019", "'")
    s = s.replace("\u201c", '"').replace("\u201d", '"')
    s = re.sub(r"\s+", " ", s).strip().lower()
    s = re.sub(r"^[^a-z0-9]+|[^a-z0-9]+$", "", s)
    return s


def _anchor_overlap_score(
    cand_prefix: str | None,
    cand_suffix: str | None,
    cand_context: str | None,
    cand_cfi: str | None,
    item: dict[str, Any],
) -> tuple[int, bool]:
    """Return (overlap_score, has_explicit_conflict) comparing two same-term anchors."""
    c_cfi = (cand_cfi or "").strip()
    i_cfi = str(item.get("cfi") or "").strip()
    if c_cfi and i_cfi:
        if c_cfi == i_cfi:
            return 200, False

    c_pre = _norm_anchor_text(cand_prefix)
    i_pre = _norm_anchor_text(item.get("prefix"))
    c_suf = _norm_anchor_text(cand_suffix)
    i_suf = _norm_anchor_text(item.get("suffix"))
    c_ctx = _norm_anchor_text(cand_context)
    i_ctx = _norm_anchor_text(item.get("context_sentence"))

    comparable = False
    score = 0
    if c_pre and i_pre:
        comparable = True
        pre_score = 0
        if c_pre.endswith(i_pre) or i_pre.endswith(c_pre):
            pre_score = 40
        elif i_pre[-12:] in c_pre or c_pre[-12:] in i_pre:
            pre_score = 20
        if pre_score == 0:
            return 0, True
        score += pre_score
    if c_suf and i_suf:
        comparable = True
        suf_score = 0
        if c_suf.startswith(i_suf) or i_suf.startswith(c_suf):
            suf_score = 40
        elif i_suf[:12] in c_suf or c_suf[:12] in i_suf:
            suf_score = 20
        if suf_score == 0:
            return 0, True
        score += suf_score
    if c_ctx and i_ctx:
        comparable = True
        if c_ctx == i_ctx:
            score += 30
        elif i_ctx in c_ctx or c_ctx in i_ctx:
            score += 15
    if c_cfi and i_cfi:
        comparable = True

    return score, (comparable and score == 0)


def _find_matching_annotation(
    candidates: list[Annotation],
    item: dict[str, Any],
) -> Annotation | None:
    """Pick the matching Annotation among same-(chapter, pid, exact, category) candidates."""
    if not candidates:
        return None
    scored: list[tuple[int, bool, Annotation]] = []
    for cand in candidates:
        score, conflict = _anchor_overlap_score(
            cand.prefix, cand.suffix, cand.context_sentence, cand.cfi, item
        )
        scored.append((score, conflict, cand))
    positive = [entry for entry in scored if entry[0] > 0]
    if positive:
        positive.sort(key=lambda e: e[0], reverse=True)
        return positive[0][2]
    if len(candidates) == 1 and not scored[0][1]:
        return candidates[0]
    return None


def _parse_iso_dt(raw: Any) -> datetime | None:
    if isinstance(raw, str) and raw:
        try:
            return datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def _has_personal_learning_state(ann: Annotation) -> bool:
    return bool(
        ann.starred
        or ann.in_personal_review
        or int(ann.mastery_level or 0) > 0
        or int(ann.review_count or 0) > 0
        or ann.next_review_at is not None
    )


def _merge_learning_state(existing: Annotation, item: dict[str, Any]) -> bool:
    """Non-destructively merge learning progress fields from a personal backup item."""
    changed = False
    if item.get("sync_scope") == "book" and existing.sync_scope != "book":
        # Restoring a backup must not widen a local mark to the whole library.
        existing.sync_scope = "book"
        changed = True
    new_starred = bool(existing.starred or item.get("starred", False))
    if new_starred != bool(existing.starred):
        existing.starred = new_starred
        changed = True

    inc_review_flag = item.get("in_personal_review")
    new_in_review = bool(existing.in_personal_review or bool(inc_review_flag))
    if new_in_review != bool(existing.in_personal_review):
        existing.in_personal_review = new_in_review
        changed = True

    inc_rev = int(item.get("review_count", 0) or 0)
    inc_mast = int(item.get("mastery_level", 0) or 0)
    inc_next_dt = _parse_iso_dt(item.get("next_review_at"))
    cur_rev = int(existing.review_count or 0)
    cur_mast = int(existing.mastery_level or 0)

    should_take_srs = (
        inc_rev > cur_rev
        or (inc_rev == cur_rev and inc_mast > cur_mast)
        or (cur_rev == 0 and cur_mast == 0 and (inc_rev > 0 or inc_mast > 0 or inc_next_dt is not None))
    )
    if should_take_srs:
        if inc_mast != cur_mast:
            existing.mastery_level = inc_mast
            changed = True
        if inc_rev != cur_rev:
            existing.review_count = inc_rev
            changed = True
        inc_ease = float(item.get("ease_factor", existing.ease_factor or 2.5) or 2.5)
        if inc_ease != float(existing.ease_factor or 2.5):
            existing.ease_factor = inc_ease
            changed = True
        inc_interval = int(item.get("interval_days", existing.interval_days or 0) or 0)
        if inc_interval != int(existing.interval_days or 0):
            existing.interval_days = inc_interval
            changed = True
        if inc_next_dt is not None and existing.next_review_at != inc_next_dt:
            existing.next_review_at = inc_next_dt
            changed = True
    else:
        if inc_mast > cur_mast:
            existing.mastery_level = inc_mast
            changed = True
        if existing.next_review_at is None and inc_next_dt is not None:
            existing.next_review_at = inc_next_dt
            changed = True

    return changed


def find_verifiable_preset_for_annotation(
    db: Session,
    book: Book,
    ann: Annotation,
) -> dict[str, Any] | None:
    """
    Attempt to locate a verifiable original preset for a legacy edited external annotation
    from its catalog/books source .ann.json pack. Returns None if unverifiable.
    """
    candidates: list[Path] = []
    # Check catalog imports pointing to this book
    imp = db.scalar(select(CatalogImport).where(CatalogImport.book_id == book.id))
    if imp and imp.path:
        local_md = settings.books_dir / imp.path
        if local_md.parent.is_dir():
            stem = local_md.stem
            for suffix in (".full.ann.json", ".ann.json"):
                cand = local_md.parent / f"{stem}{suffix}"
                if cand.is_file():
                    candidates.append(cand)
        cache_dir = settings.data_dir / "catalog"
        if cache_dir.is_dir():
            for cand in cache_dir.rglob("*.ann.json"):
                candidates.append(cand)

    # Fallback: scan books/ for a matching pack by content_fingerprint
    if not candidates and settings.books_dir.is_dir():
        for cand in sorted(settings.books_dir.rglob("*.full.ann.json")):
            candidates.append(cand)
        for cand in sorted(settings.books_dir.rglob("*.ann.json")):
            if cand not in candidates:
                candidates.append(cand)

    seen: set[Path] = set()
    for pack_path in candidates:
        if pack_path in seen:
            continue
        seen.add(pack_path)
        try:
            data = json.loads(pack_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        meta_fp = (data.get("book_meta") or {}).get("content_fingerprint")
        if meta_fp and book.content_fingerprint and meta_fp != book.content_fingerprint:
            continue
        if not meta_fp and not imp:
            continue
        matches: list[tuple[int, dict[str, Any]]] = []
        for item in data.get("annotations") or []:
            if (
                int(item.get("chapter_index", 0)) == ann.chapter_index
                and str(item.get("paragraph_id", "")) == ann.paragraph_id
                and (item.get("exact") or "").strip() == ann.exact
                and str(item.get("category_key", "vocab")) == ann.category_key
            ):
                score, conflict = _anchor_overlap_score(
                    ann.prefix, ann.suffix, ann.context_sentence, ann.cfi, item
                )
                if not conflict or score > 0:
                    matches.append((score, item))
        if matches:
            matches.sort(key=lambda pair: pair[0], reverse=True)
            best_item = matches[0][1]
            return {
                "source": f"pack:{pack_path.name}",
                **extract_preset_fields(
                    best_item.get("short_gloss", ""),
                    best_item.get("note", ""),
                    best_item.get("extra_data") if isinstance(best_item.get("extra_data"), dict) else None,
                ),
            }
    return None


def _book_note_key(item: dict[str, Any]) -> tuple[str, int | None, str, str]:
    return (
        item.get("scope", "chapter"),
        item.get("chapter_index"),
        (item.get("title") or "").strip(),
        item.get("note_type", "summary"),
    )


def smart_merge_study_pack(
    db: Session,
    book_id: UUID,
    payload: dict[str, Any],
    origin_for_new: str = "external",
    *,
    commit: bool = True,
    restore_edits: bool = False,
    import_mode: Literal["auto", "restore_backup", "pack_update"] = "auto",
) -> dict[str, Any]:
    """
    Merge generated or imported .ann.json annotations/links/entities into PostgreSQL.
    NEVER overwrites or resurrects records with origin == 'user' or state IN ('edited', 'deleted').
    Distinguishes personal backup restoration from curated pack updates.
    """
    raw_anns = payload.get("annotations") or []
    if import_mode == "pack_update":
        is_backup_restore = False
    elif restore_edits or import_mode == "restore_backup":
        is_backup_restore = True
    else:
        book_meta = payload.get("book_meta") or {}
        is_backup_restore = (
            payload.get("export_kind") == "personal_backup"
            or bool(book_meta.get("id"))
            or bool(payload.get("deleted_annotations"))
            or bool(payload.get("deleted_book_notes"))
            or any(
                isinstance(a, dict)
                and (
                    a.get("state") == "edited"
                    or a.get("origin") == "user"
                    or bool(a.get("preset_snapshot"))
                    or bool(a.get("starred"))
                    or bool(a.get("in_personal_review"))
                    or int(a.get("review_count", 0) or 0) > 0
                    or int(a.get("mastery_level", 0) or 0) > 0
                )
                for a in raw_anns
            )
        )

    existing_anns = list(
        db.scalars(select(Annotation).where(Annotation.book_id == book_id)).all()
    )
    ann_index: dict[tuple[int, str, str, str], list[Annotation]] = defaultdict(list)
    for a in existing_anns:
        ann_index[(a.chapter_index, a.paragraph_id, a.exact, a.category_key)].append(a)

    inserted_annotations = 0
    updated_annotations = 0
    preserved_annotations = 0

    # Several user meanings can share even the same CFI. Match a backup row
    # only once, without ever converting a coincident book preset to a user row.
    restored_marks: set[Annotation] = set()
    for item in raw_anns:
        exact = (item.get("exact") or "").strip()
        if not exact:
            continue
        ch_idx = int(item.get("chapter_index", 0))
        pid = str(item.get("paragraph_id", ""))
        cat_key = str(item.get("category_key", "vocab"))
        key = (ch_idx, pid, exact, cat_key)

        candidates = ann_index.get(key, [])
        restoring_user = is_backup_restore and item.get("origin") == "user"
        if restoring_user:
            candidates = [a for a in candidates if a.origin == "user" and a not in restored_marks]
            candidates.sort(key=lambda a: (a.short_gloss != item.get("short_gloss"), a.note != item.get("note")))
        elif is_backup_restore and item.get("origin") == "external":
            candidates = [a for a in candidates if a.origin == "external"]
        existing = _find_matching_annotation(candidates, item)
        if restoring_user and existing is not None:
            restored_marks.add(existing)
        incoming_extra = item.get("extra_data") if isinstance(item.get("extra_data"), dict) else {}
        incoming_preset_fields = extract_preset_fields(
            item.get("short_gloss", ""),
            item.get("note", ""),
            incoming_extra,
        )
        incoming_snapshot = item.get("preset_snapshot") if isinstance(item.get("preset_snapshot"), dict) else None
        incoming_is_personal = item.get("state") == "edited" or item.get("origin") == "user"

        if existing is not None:
            if existing.origin == "user" or existing.state in ("edited", "deleted"):
                # Preserve all user edits/deletions; record latest external preset for diffing
                if existing.origin == "external" and existing.state == "edited" and not incoming_is_personal:
                    snap = copy.deepcopy(existing.preset_snapshot or {})
                    snap["latest"] = {
                        "source": "study_pack_merge",
                        **incoming_preset_fields,
                    }
                    existing.preset_snapshot = snap
                if is_backup_restore and existing.state != "deleted":
                    _merge_learning_state(existing, item)
                preserved_annotations += 1
                continue

            if is_backup_restore and incoming_is_personal:
                # Restoring a personal backup onto an untouched active external row
                existing.short_gloss = item.get("short_gloss", existing.short_gloss)
                existing.note = item.get("note", existing.note)
                existing.sentence_zh = item.get("sentence_zh", existing.sentence_zh)
                if item.get("context_sentence"):
                    existing.context_sentence = item["context_sentence"]
                if item.get("style"):
                    existing.style = item["style"]
                if item.get("tags") is not None:
                    existing.tags = list(item["tags"])
                if incoming_extra:
                    existing.extra_data = _deep_merge_extra_data(existing.extra_data, incoming_extra)
                _merge_learning_state(existing, item)
                cur_snap = copy.deepcopy(existing.preset_snapshot or {})
                if incoming_snapshot and incoming_snapshot.get("initial"):
                    cur_snap["initial"] = cur_snap.get("initial") or copy.deepcopy(incoming_snapshot["initial"])
                    if incoming_snapshot.get("latest"):
                        cur_snap["latest"] = copy.deepcopy(incoming_snapshot["latest"])
                existing.preset_snapshot = cur_snap or existing.preset_snapshot
                if item.get("origin") == "user":
                    existing.origin = "user"
                existing.state = "edited" if item.get("state") == "edited" else existing.state
                updated_annotations += 1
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
            if incoming_extra:
                existing.extra_data = _deep_merge_extra_data(existing.extra_data, incoming_extra)
            if is_backup_restore:
                _merge_learning_state(existing, item)
            existing.preset_snapshot = {
                **(copy.deepcopy(existing.preset_snapshot or {})),
                "initial": (
                    (existing.preset_snapshot or {}).get("initial")
                    or {"source": "study_pack", **incoming_preset_fields}
                ),
                "latest": {"source": "study_pack", **incoming_preset_fields},
            }
            updated_annotations += 1
        else:
            next_review_dt = _parse_iso_dt(item.get("next_review_at"))
            origin_val = origin_for_new if item.get("origin") != "user" else "user"
            mastery_val = int(item.get("mastery_level", 0) or 0)
            review_cnt = int(item.get("review_count", 0) or 0)
            explicit_in_review = item.get("in_personal_review")
            in_review = (
                bool(explicit_in_review)
                if explicit_in_review is not None
                else (
                    origin_val == "user"
                    or mastery_val > 0
                    or review_cnt > 0
                    or next_review_dt is not None
                )
            )
            snapshot_val = copy.deepcopy(incoming_snapshot) if incoming_snapshot is not None else None
            if snapshot_val is None and origin_val == "external" and not (is_backup_restore and item.get("state") == "edited"):
                snapshot_val = {
                    "initial": {"source": "study_pack", **incoming_preset_fields},
                }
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
                extra_data=copy.deepcopy(incoming_extra),
                mastery_level=mastery_val,
                ease_factor=float(item.get("ease_factor", 2.5) or 2.5),
                interval_days=int(item.get("interval_days", 0) or 0),
                review_count=review_cnt,
                next_review_at=next_review_dt,
                sync_scope="book" if item.get("sync_scope") == "book" else "global",
                in_personal_review=in_review,
                preset_snapshot=snapshot_val,
                starred=bool(item.get("starred", False)),
                origin=origin_val,
                state="edited" if is_backup_restore and item.get("state") == "edited" else "active",
            )
            db.add(new_ann)
            ann_index[key].append(new_ann)
            if restoring_user:
                restored_marks.add(new_ann)
            inserted_annotations += 1

    # Restore deleted-annotation tombstones from personal backups
    if is_backup_restore:
        for ditem in payload.get("deleted_annotations") or []:
            exact = (ditem.get("exact") or "").strip()
            if not exact:
                continue
            ch_idx = int(ditem.get("chapter_index", 0))
            pid = str(ditem.get("paragraph_id", ""))
            cat_key = str(ditem.get("category_key", "vocab"))
            key = (ch_idx, pid, exact, cat_key)
            existing = _find_matching_annotation(ann_index.get(key, []), ditem)
            if existing is not None:
                # Never let an old tombstone hide local user edits, user-created annotations, or learning history
                if (
                    existing.origin == "user"
                    or existing.state == "edited"
                    or _has_personal_learning_state(existing)
                ):
                    preserved_annotations += 1
                    continue
                existing.state = "deleted"
                preserved_annotations += 1
            else:
                tomb = Annotation(
                    book_id=book_id,
                    category_key=cat_key,
                    chapter_index=ch_idx,
                    paragraph_id=pid,
                    exact=exact,
                    prefix=ditem.get("prefix", ""),
                    suffix=ditem.get("suffix", ""),
                    context_sentence=ditem.get("context_sentence", ""),
                    cfi=ditem.get("cfi"),
                    origin="user" if ditem.get("origin") == "user" else "external",
                    state="deleted",
                )
                db.add(tomb)
                ann_index[key].append(tomb)
                preserved_annotations += 1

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
            incoming_label = item.get("label", existing.label)
            incoming_note = item.get("note", existing.note)
            content_differs = incoming_note != existing.note or incoming_label != existing.label
            existing.label = incoming_label
            existing.note = incoming_note
            if item.get("color"):
                existing.color = item["color"]
            if item.get("line_style"):
                existing.line_style = item["line_style"]
            if is_backup_restore:
                if item.get("origin") == "user":
                    existing.origin = "user"
                if item.get("state") == "edited" or (item.get("state") is None and content_differs):
                    existing.state = "edited"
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
                state="edited" if is_backup_restore and item.get("state") == "edited" else "active",
            )
            db.add(new_lnk)
            link_index[key] = new_lnk
            inserted_links += 1

    if is_backup_restore:
        for dlnk in payload.get("deleted_links") or []:
            from_exact = (dlnk.get("from_exact") or "").strip()
            to_exact = (dlnk.get("to_exact") or "").strip()
            if not from_exact or not to_exact:
                continue
            f_ch = int(dlnk.get("from_chapter", 0))
            f_pid = str(dlnk.get("from_pid", ""))
            t_ch = int(dlnk.get("to_chapter", 0))
            t_pid = str(dlnk.get("to_pid", ""))
            l_type = str(dlnk.get("link_type", "coreference"))
            key = (f_ch, f_pid, from_exact, t_ch, t_pid, to_exact, l_type)
            existing_lnk = link_index.get(key)
            if existing_lnk is not None:
                if existing_lnk.origin == "user" or existing_lnk.state == "edited":
                    preserved_links += 1
                    continue
                existing_lnk.state = "deleted"
                preserved_links += 1
            else:
                tomb_lnk = Link(
                    book_id=book_id,
                    link_type=l_type,
                    from_chapter=f_ch,
                    from_pid=f_pid,
                    from_exact=from_exact,
                    to_chapter=t_ch,
                    to_pid=t_pid,
                    to_exact=to_exact,
                    origin="user" if dlnk.get("origin") == "user" else "external",
                    state="deleted",
                )
                db.add(tomb_lnk)
                link_index[key] = tomb_lnk
                preserved_links += 1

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
    updated_paragraph_notes = 0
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
            inc_summary = pn_item.get("summary_zh", existing_pn.summary_zh)
            inc_note = pn_item.get("note", existing_pn.note)
            inc_tags = list(pn_item["tags"]) if pn_item.get("tags") is not None else None
            content_differs = (
                inc_summary != existing_pn.summary_zh
                or inc_note != existing_pn.note
                or (inc_tags is not None and inc_tags != list(existing_pn.tags or []))
            )
            existing_pn.summary_zh = inc_summary
            existing_pn.note = inc_note
            if inc_tags is not None:
                existing_pn.tags = inc_tags
            if is_backup_restore:
                if pn_item.get("origin") == "user":
                    existing_pn.origin = "user"
                if pn_item.get("state") == "edited" or (pn_item.get("state") is None and content_differs):
                    existing_pn.state = "edited"
            updated_paragraph_notes += 1
        else:
            new_pn = ParagraphNote(
                book_id=book_id,
                chapter_index=ch_idx,
                paragraph_id=pid,
                summary_zh=pn_item.get("summary_zh", ""),
                note=pn_item.get("note", ""),
                tags=list(pn_item.get("tags") or []),
                origin="user" if pn_item.get("origin") == "user" else origin_for_new,
                state="edited" if is_backup_restore and pn_item.get("state") == "edited" else "active",
            )
            db.add(new_pn)
            existing_pnotes[(ch_idx, pid)] = new_pn
            inserted_paragraph_notes += 1

    if is_backup_restore:
        for dpn in payload.get("deleted_paragraph_notes") or []:
            ch_idx = int(dpn.get("chapter_index", 0))
            pid = str(dpn.get("paragraph_id", "")).strip()
            if not pid:
                continue
            existing_pn = existing_pnotes.get((ch_idx, pid))
            if existing_pn is not None:
                if existing_pn.origin == "user" or existing_pn.state == "edited":
                    preserved_paragraph_notes += 1
                    continue
                existing_pn.state = "deleted"
                preserved_paragraph_notes += 1
            else:
                tomb_pn = ParagraphNote(
                    book_id=book_id,
                    chapter_index=ch_idx,
                    paragraph_id=pid,
                    origin="user" if dpn.get("origin") == "user" else "external",
                    state="deleted",
                )
                db.add(tomb_pn)
                existing_pnotes[(ch_idx, pid)] = tomb_pn
                preserved_paragraph_notes += 1

    # Book / chapter notes (layer 4) smart merge preserving user edits & distinct same-title notes
    existing_bnotes: dict[tuple[str, int | None, str, str], list[BookNote]] = defaultdict(list)
    for bn in db.scalars(select(BookNote).where(BookNote.book_id == book_id)).all():
        b_key = (bn.scope, bn.chapter_index, (bn.title or "").strip(), bn.note_type)
        existing_bnotes[b_key].append(bn)
    inserted_book_notes = 0
    updated_book_notes = 0
    if is_backup_restore:
        # Replay deletions before restoring any distinct personal notes with the
        # same title. A deletion can only replace an untouched preset.
        for deleted in payload.get("deleted_book_notes") or []:
            if not {"scope", "title", "note_type"}.issubset(deleted):
                continue
            key = _book_note_key(deleted)
            matches = existing_bnotes[key]
            if any(b.state == "deleted" for b in matches):
                continue
            preset = next((b for b in matches if b.origin == "external" and b.state == "active"), None)
            if preset is not None:
                preset.state = "deleted"
                preset.content = ""
            else:
                scope, ch_idx, title, note_type = key
                marker = BookNote(
                    book_id=book_id, scope=scope, chapter_index=ch_idx, title=title,
                    note_type=note_type, origin="external", state="deleted", content="",
                )
                db.add(marker)
                matches.append(marker)
            updated_book_notes += 1

    for bn_item in payload.get("book_notes", []):
        key = _book_note_key(bn_item)
        scope, ch_idx, title, note_type = key
        content = bn_item.get("content", "")
        if not content and not title:
            continue
        inc_origin = "user" if bn_item.get("origin") == "user" else origin_for_new
        # Old personal ann.v2 backups omitted both fields. We cannot tell which
        # summaries were edited, so protect them only when restoring a backup.
        inc_edited = is_backup_restore and (
            bn_item.get("state") == "edited" or not bn_item.get("origin") or not bn_item.get("state")
        )
        inc_is_personal = inc_origin == "user" or inc_edited
        matches = existing_bnotes.get(key, [])

        if any(b.state == "deleted" for b in matches) and not (is_backup_restore and inc_is_personal):
            continue
        matches = [b for b in matches if b.state != "deleted"]
        exact_match = next((b for b in matches if b.content == content), None)
        if exact_match is not None:
            if (
                is_backup_restore
                and inc_is_personal
                and exact_match.origin == "external"
                and exact_match.state == "active"
            ):
                if bn_item.get("origin") == "user":
                    exact_match.origin = "user"
                if inc_edited:
                    exact_match.state = "edited"
                updated_book_notes += 1
            continue

        if matches:
            ext_active = next((b for b in matches if b.origin == "external" and b.state == "active"), None)
            if is_backup_restore:
                if ext_active is not None and (
                    bn_item.get("origin") != "user" or not any(b.origin == "user" for b in matches)
                ):
                    ext_active.content = content
                    if bn_item.get("origin") == "user":
                        ext_active.origin = "user"
                    ext_active.state = "edited"
                    updated_book_notes += 1
                    continue
                # Otherwise target already has a different personal note with same title:
                # fall through to insert a separate BookNote so neither note is lost.
            else:
                if ext_active is not None:
                    ext_active.content = content
                    updated_book_notes += 1
                continue

        new_bn = BookNote(
            book_id=book_id,
            scope=scope,
            chapter_index=ch_idx,
            title=title,
            content=content,
            note_type=note_type,
            origin=inc_origin,
            state="edited" if inc_edited else "active",
        )
        db.add(new_bn)
        existing_bnotes[key].append(new_bn)
        inserted_book_notes += 1

    if (
        inserted_annotations
        or updated_annotations
        or inserted_links
        or updated_links
        or inserted_paragraph_notes
        or updated_paragraph_notes
        or inserted_book_notes
        or updated_book_notes
    ):
        book_row = db.get(Book, book_id)
        if book_row is not None:
            book_row.pack_version = int(book_row.pack_version or 1) + 1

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

    deleted_anns = list(
        db.scalars(
            select(Annotation)
            .where(Annotation.book_id == book.id, Annotation.state == "deleted")
            .order_by(Annotation.chapter_index, Annotation.paragraph_id)
        ).all()
    )
    deleted_links = list(
        db.scalars(
            select(Link)
            .where(Link.book_id == book.id, Link.state == "deleted")
            .order_by(Link.from_chapter, Link.from_pid)
        ).all()
    )
    deleted_pnotes = list(
        db.scalars(
            select(ParagraphNote)
            .where(ParagraphNote.book_id == book.id, ParagraphNote.state == "deleted")
            .order_by(ParagraphNote.chapter_index, ParagraphNote.paragraph_id)
        ).all()
    )

    return {
        "format": "english-annotated-reading.ann.v2",
        "export_kind": "personal_backup",
        "book_meta": {
            "id": str(book.id),
            "title": book.title,
            "author": book.author,
            "source_type": book.source_type,
            "generation_mode": book.generation_mode,
            "content_fingerprint": book.content_fingerprint,
            "reading_progress": book.reading_progress or {},
            "preferences": book.preferences or {},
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
                "sync_scope": a.sync_scope,
                "in_personal_review": bool(a.in_personal_review),
                "preset_snapshot": a.preset_snapshot,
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
                "origin": bn.origin,
                "state": bn.state,
            }
            for bn in book_notes
            if bn.state != "deleted"
        ],
        "deleted_book_notes": [
            {
                "scope": bn.scope,
                "chapter_index": bn.chapter_index,
                "title": bn.title,
                "note_type": bn.note_type,
            }
            for bn in book_notes
            if bn.state == "deleted"
        ],
        "deleted_annotations": [
            {
                "chapter_index": a.chapter_index,
                "paragraph_id": a.paragraph_id,
                "exact": a.exact,
                "prefix": a.prefix,
                "suffix": a.suffix,
                "context_sentence": a.context_sentence,
                "cfi": a.cfi,
                "category_key": a.category_key,
                "origin": a.origin,
                "state": a.state,
            }
            for a in deleted_anns
        ],
        "deleted_links": [
            {
                "link_type": l.link_type,
                "from_chapter": l.from_chapter,
                "from_pid": l.from_pid,
                "from_exact": l.from_exact,
                "to_chapter": l.to_chapter,
                "to_pid": l.to_pid,
                "to_exact": l.to_exact,
                "origin": l.origin,
                "state": l.state,
            }
            for l in deleted_links
        ],
        "deleted_paragraph_notes": [
            {
                "chapter_index": pn.chapter_index,
                "paragraph_id": pn.paragraph_id,
                "origin": pn.origin,
                "state": pn.state,
            }
            for pn in deleted_pnotes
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
    import_mode: Literal["auto", "restore_backup", "pack_update"] = "auto",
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
        import_mode=import_mode,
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
