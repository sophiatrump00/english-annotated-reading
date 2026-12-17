#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.pipeline.anchor_verifier import verify_annotations_and_links  # noqa: E402
from app.pipeline.epub_compiler import (  # noqa: E402
    compile_canonical_epub3,
    compute_document_fingerprint,
    extract_chapters_from_epub,
)
from app.pipeline.ingest import ingest_epub, ingest_pdf, ingest_txt_or_md  # noqa: E402
from app.pipeline.models import ParsedChapter, ParsedParagraph  # noqa: E402

VALID_CATEGORIES = {
    "vocab",
    "idiom",
    "nuance",
    "syntax",
    "rhetoric",
    "key_point",
    "clause_box",
    "question",
    "free_mark",
}


def _parse_chapter_selection(spec: str | None) -> set[int] | None:
    if not spec or not spec.strip():
        return None
    selected: set[int] = set()
    for part in spec.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            start_s, end_s = part.split("-", 1)
            start_i, end_i = int(start_s.strip()), int(end_s.strip())
            if end_i < start_i:
                start_i, end_i = end_i, start_i
            selected.update(range(start_i, end_i + 1))
        else:
            selected.add(int(part))
    return selected


def _parse_book_to_canonical(
    input_path: Path,
    pdf_engine: str = "pymupdf4llm",
    title_override: str | None = None,
) -> dict[str, Any]:
    raw = input_path.read_bytes()
    ext = input_path.suffix.lower()
    if ext in {".txt", ".md", ".markdown"}:
        parsed = ingest_txt_or_md(raw, input_path.name)
    elif ext == ".pdf":
        parsed = ingest_pdf(raw, input_path.name, engine=pdf_engine)
    elif ext == ".epub":
        parsed = ingest_epub(raw, input_path.name)
    else:
        raise ValueError(f"Unsupported input file type: {ext}")

    if title_override and title_override.strip():
        parsed.title = title_override.strip()

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_epub = Path(tmp_dir) / "canonical.epub"
        _, fingerprint = compile_canonical_epub3(parsed, tmp_epub)
        chapters = extract_chapters_from_epub(tmp_epub)
        # Recompute fingerprint from extracted chapters if needed for consistency
        if not fingerprint:
            fingerprint = compute_document_fingerprint(chapters)

    chapter_dicts: list[dict[str, Any]] = []
    total_words = 0
    for ch in chapters:
        ch_words = sum(len(p.text.split()) for p in ch.paragraphs)
        total_words += ch_words
        chapter_dicts.append(
            {
                "index": ch.index,
                "title": ch.title,
                "word_count": ch_words,
                "paragraph_count": len(ch.paragraphs),
                "paragraphs": [
                    {"pid": p.pid, "tag": p.tag, "text": p.text}
                    for p in ch.paragraphs
                ],
            }
        )

    return {
        "title": parsed.title,
        "author": parsed.author,
        "source_type": parsed.source_type,
        "content_fingerprint": fingerprint,
        "total_words": total_words,
        "chapters": chapter_dicts,
    }


def _load_chapters_from_source(
    source_path: Path,
    pdf_engine: str = "pymupdf4llm",
) -> tuple[list[ParsedChapter], dict[int, int]]:
    if source_path.suffix.lower() == ".json":
        data = json.loads(source_path.read_text(encoding="utf-8"))
        raw_chapters = data.get("chapters", [])
    else:
        skel = _parse_book_to_canonical(source_path, pdf_engine=pdf_engine)
        raw_chapters = skel["chapters"]

    chapters: list[ParsedChapter] = []
    word_counts: dict[int, int] = {}
    for ch in raw_chapters:
        idx = int(ch["index"])
        paras = [
            ParsedParagraph(
                pid=str(p["pid"]),
                tag=str(p.get("tag", "p")),
                text=str(p["text"]),
            )
            for p in ch.get("paragraphs", [])
        ]
        chapters.append(ParsedChapter(index=idx, title=str(ch.get("title", f"Chapter {idx + 1}")), paragraphs=paras))
        word_counts[idx] = int(ch.get("word_count") or sum(len(p.text.split()) for p in paras))
    return chapters, word_counts


def _format_chapters_text(chapters: list[dict[str, Any]], selected: set[int] | None) -> str:
    blocks: list[str] = []
    for ch in chapters:
        idx = int(ch["index"])
        if selected is not None and idx not in selected:
            continue
        blocks.append(f"[ch={idx}] {ch['title']} ({ch['word_count']} words)")
        for p in ch["paragraphs"]:
            blocks.append(f"[{p['pid']}] {p['text']}")
        blocks.append("")
    return "\n".join(blocks).rstrip() + "\n"


def cmd_extract(args: argparse.Namespace) -> int:
    input_path = Path(args.input_file)
    if not input_path.is_file():
        print(f"Error: file not found: {input_path}", file=sys.stderr)
        return 1

    skeleton = _parse_book_to_canonical(
        input_path,
        pdf_engine=args.pdf_engine,
        title_override=args.title,
    )
    selected = _parse_chapter_selection(args.chapters)

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(skeleton, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Skeleton written: {out_path}")

    if args.text_out:
        text_path = Path(args.text_out)
        text_path.parent.mkdir(parents=True, exist_ok=True)
        text_path.write_text(_format_chapters_text(skeleton["chapters"], selected), encoding="utf-8")
        print(f"Chapter text written: {text_path}")

    print(
        f"Title: {skeleton['title']} | Chapters: {len(skeleton['chapters'])} | "
        f"Total words: {skeleton['total_words']} | Fingerprint: {skeleton['content_fingerprint'][:12]}"
    )
    for ch in skeleton["chapters"]:
        if selected is not None and int(ch["index"]) not in selected:
            continue
        print(f"  ch={ch['index']:>2} | {ch['word_count']:>6} words | {ch['paragraph_count']:>4} paras | {ch['title']}")

    if args.print_text:
        print("\n" + _format_chapters_text(skeleton["chapters"], selected))
    return 0


def _normalize_term(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip()).lower()


def cmd_verify(args: argparse.Namespace) -> int:
    source_path = Path(args.source)
    ann_path = Path(args.ann_json)
    if not source_path.is_file():
        print(f"Error: source not found: {source_path}", file=sys.stderr)
        return 1
    if not ann_path.is_file():
        print(f"Error: annotation JSON not found: {ann_path}", file=sys.stderr)
        return 1

    chapters, word_counts = _load_chapters_from_source(source_path, pdf_engine=args.pdf_engine)
    payload = json.loads(ann_path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        print("Error: annotation JSON root must be an object", file=sys.stderr)
        return 1

    raw_anns = list(payload.get("annotations") or [])
    raw_links = list(payload.get("links") or [])
    ver = verify_annotations_and_links(chapters, raw_anns, raw_links)

    invalid_categories: list[dict[str, Any]] = []
    seen_keys: set[tuple[int, str, str, str]] = set()
    duplicates: list[dict[str, Any]] = []

    for ann in ver.annotations:
        cat = str(ann.get("category_key") or "")
        if cat not in VALID_CATEGORIES:
            invalid_categories.append({"exact": ann.get("exact", ""), "category_key": cat})
        key = (
            int(ann.get("chapter_index", 0)),
            str(ann.get("paragraph_id", "")),
            str(ann.get("exact", "")),
            cat,
        )
        if key in seen_keys:
            duplicates.append({"chapter_index": key[0], "paragraph_id": key[1], "exact": key[2], "category_key": cat})
        else:
            seen_keys.add(key)

    lexicon_overlaps: list[dict[str, str]] = []
    if args.lexicon:
        lex_path = Path(args.lexicon)
        if lex_path.is_file():
            lex = json.loads(lex_path.read_text(encoding="utf-8"))
            mastered = {_normalize_term(t) for t in (lex.get("mastered_terms") or [])}
            dismissed: set[str] = set()
            for item in lex.get("dismissed_terms") or []:
                if isinstance(item, dict):
                    dismissed.add(_normalize_term(str(item.get("term") or "")))
                else:
                    dismissed.add(_normalize_term(str(item)))
            for ann in ver.annotations:
                norm = _normalize_term(str(ann.get("exact") or ""))
                if norm in mastered:
                    lexicon_overlaps.append({"exact": ann["exact"], "reason": "mastered_term"})
                elif norm in dismissed:
                    lexicon_overlaps.append({"exact": ann["exact"], "reason": "dismissed_term"})

    summary = ver.summary()
    print("=== Study Pack Verification Report ===")
    print(
        f"Total raw: {summary['total_raw']} | Verified: {summary['verified_count']} "
        f"({summary['pass_rate'] * 100:.1f}%) | Auto-corrected: {summary['corrected_count']} | "
        f"Dropped: {summary['dropped_count']}"
    )

    if summary["dropped_items"]:
        print("\nDropped (unmatched) items:")
        for item in summary["dropped_items"][:20]:
            print(f"  - [{item['kind']}] ch={item['chapter_index']} pid={item['paragraph_id']} exact={item['exact']!r}")

    if invalid_categories:
        print(f"\nWarning: {len(invalid_categories)} invalid category_key entries:")
        for item in invalid_categories[:10]:
            print(f"  - {item['category_key']!r} on {item['exact']!r}")

    if duplicates:
        print(f"\nWarning: {len(duplicates)} duplicate annotation keys:")
        for d in duplicates[:10]:
            print(f"  - ch={d['chapter_index']} pid={d['paragraph_id']} ({d['category_key']}) {d['exact']!r}")

    if lexicon_overlaps:
        print(f"\nWarning: {len(lexicon_overlaps)} overlap(s) with personal mastered/dismissed lexicon:")
        for ov in lexicon_overlaps[:20]:
            print(f"  - [{ov['reason']}] {ov['exact']!r}")

    print("\nPer-chapter density:")
    for ch_idx_str, count in sorted(summary["per_chapter_counts"].items(), key=lambda x: int(x[0])):
        ch_idx = int(ch_idx_str)
        words = max(1, word_counts.get(ch_idx, 1))
        per_1k = count / words * 1000.0
        flag = " [OVER BUDGET]" if per_1k > args.max_per_1k else ""
        print(f"  ch={ch_idx:>2}: {count:>3} anns / {words:>5} words ({per_1k:.1f} per 1k){flag}")

    if args.output:
        out_payload = dict(payload)
        out_payload.setdefault("format", "english-annotated-reading.ann.v2")
        out_payload["annotations"] = ver.annotations
        out_payload["links"] = ver.links
        out_payload["verification"] = summary
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(out_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nVerified study pack written: {out_path}")

    return 0 if summary["dropped_count"] == 0 else 2


def cmd_import(args: argparse.Namespace) -> int:
    ann_path = Path(args.ann_json)
    if not ann_path.is_file():
        print(f"Error: annotation JSON not found: {ann_path}", file=sys.stderr)
        return 1

    base = args.server.rstrip("/")
    if args.file:
        book_path = Path(args.file)
        if not book_path.is_file():
            print(f"Error: book file not found: {book_path}", file=sys.stderr)
            return 1
        data: dict[str, str] = {
            "generation_mode": args.mode,
            "pdf_engine": args.pdf_engine,
            "auto_generate": "false",
        }
        if args.title:
            data["title"] = args.title
        with book_path.open("rb") as bf, ann_path.open("rb") as af:
            resp = httpx.post(
                f"{base}/api/books/upload",
                data=data,
                files={
                    "file": (book_path.name, bf, "application/octet-stream"),
                    "ann_file": (ann_path.name, af, "application/json"),
                },
                timeout=120.0,
            )
        resp.raise_for_status()
        res = resp.json()
        book = res["book"]
        gen = res["generation"]
        print(f"Uploaded & merged book: {book['title']} (id={book['id']})")
        _print_merge_stats(gen)
        return 0

    if args.book_id:
        payload = json.loads(ann_path.read_text(encoding="utf-8"))
        resp = httpx.post(
            f"{base}/api/books/{args.book_id}/import.ann.json",
            json=payload,
            timeout=60.0,
        )
        resp.raise_for_status()
        _print_merge_stats(resp.json())
        return 0

    print("Error: specify either --file <book_file> or --book-id <uuid>", file=sys.stderr)
    return 1


def _print_merge_stats(stats: dict[str, Any]) -> None:
    print(
        f"Merge result: +{stats.get('inserted_annotations', 0)} annotations "
        f"(updated={stats.get('updated_annotations', 0)}, preserved={stats.get('preserved_annotations', 0)}), "
        f"+{stats.get('inserted_links', 0)} links, +{stats.get('inserted_entities', 0)} entities, "
        f"+{stats.get('inserted_paragraph_notes', 0)} p-notes, +{stats.get('inserted_book_notes', 0)} book-notes"
    )
    ver = stats.get("verification") or {}
    if ver and not ver.get("skipped"):
        print(
            f"Verification: {ver.get('verified_count', 0)}/{ver.get('total_raw', 0)} passed "
            f"({float(ver.get('pass_rate', 1.0)) * 100:.1f}%), "
            f"corrected={ver.get('corrected_count', 0)}, dropped={ver.get('dropped_count', 0)}"
        )
        for item in (ver.get("dropped_items") or [])[:15]:
            print(f"  dropped [{item.get('kind')}] ch={item.get('chapter_index')} pid={item.get('paragraph_id')} {item.get('exact')!r}")


def cmd_feedback(args: argparse.Namespace) -> int:
    base = args.server.rstrip("/")
    params: dict[str, Any] = {}
    if args.chapter is not None:
        params["chapter_index"] = args.chapter
    resp = httpx.get(f"{base}/api/books/{args.book_id}/calibration-report", params=params, timeout=30.0)
    resp.raise_for_status()
    report = resp.json()

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Calibration report written: {out_path}")

    s = report["summary"]
    prec = f"{s['precision'] * 100:.1f}%" if s["precision"] is not None else "N/A"
    rec = f"{s['recall'] * 100:.1f}%" if s["recall"] is not None else "N/A"
    ch_label = f"ch={report['chapter_index']}" if report["chapter_index"] is not None else "all chapters"
    print(f"=== Calibration Report: {report['book_title']} ({ch_label}) ===")
    print(
        f"External total={s['external_total']} (kept={s['kept']}, edited={s['edited']}, deleted={s['deleted']}) | "
        f"User added={s['user_added']} | Precision={prec} | Recall={rec}"
    )
    if report["by_category"]:
        print("\nBy category:")
        for cat, counts in sorted(report["by_category"].items()):
            print(
                f"  {cat:<12} kept={counts['kept']:>3} edited={counts['edited']:>3} "
                f"deleted={counts['deleted']:>3} user_added={counts['user_added']:>3}"
            )
    if report["deleted_items"]:
        print("\nDeleted external items (noise):")
        for it in report["deleted_items"][:20]:
            print(f"  - [{it['category_key']}] {it['exact']!r} ({it['short_gloss']})")
    if report["user_added_items"]:
        print("\nUser-added items (missed):")
        for it in report["user_added_items"][:20]:
            print(f"  - [{it['category_key']}] {it['exact']!r} ({it['short_gloss']})")
    if report["edited_items"]:
        print("\nUser-edited items (style refinements):")
        for it in report["edited_items"][:20]:
            print(f"  - [{it['category_key']}] {it['exact']!r} -> {it['short_gloss']}")
    return 0


def cmd_lexicon(args: argparse.Namespace) -> int:
    base = args.server.rstrip("/")
    resp = httpx.get(f"{base}/api/profile/lexicon", timeout=30.0)
    resp.raise_for_status()
    lex = resp.json()

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(lex, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Personal lexicon written: {out_path}")

    s = lex["summary"]
    print(
        f"Personal Lexicon: mastered={s['mastered_count']}, dismissed={s['dismissed_count']}, "
        f"learning={s['learning_count']}, user_added_total={s['user_added_total']}"
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Local pre-processing, verification, import & calibration CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_ext = sub.add_parser("extract", help="Extract canonical chapter/paragraph skeleton matching backend EPUB3 parser")
    p_ext.add_argument("input_file", help="Path to .txt, .md, .pdf, or .epub")
    p_ext.add_argument("-o", "--output", help="Output skeleton JSON path")
    p_ext.add_argument("--title", help="Optional book title override")
    p_ext.add_argument("--pdf-engine", default="pymupdf4llm", choices=["pymupdf4llm", "docling"])
    p_ext.add_argument("--chapters", help="Chapter indices for text dump (e.g. 0,1 or 0-2)")
    p_ext.add_argument("--text-out", help="Write clean [pid] paragraph text for selected chapters")
    p_ext.add_argument("--print-text", action="store_true", help="Print formatted chapter text to stdout")
    p_ext.set_defaults(func=cmd_extract)

    p_ver = sub.add_parser("verify", help="Verify .ann.json anchors, density, and lexicon overlap locally")
    p_ver.add_argument("source", help="Skeleton JSON or original book file (.txt/.md/.pdf/.epub)")
    p_ver.add_argument("ann_json", help="Generated .ann.json file to verify")
    p_ver.add_argument("-o", "--output", help="Write verified & anchor-repaired .ann.json")
    p_ver.add_argument("--lexicon", help="Optional lexicon JSON from `lexicon` command to check overlaps")
    p_ver.add_argument("--max-per-1k", type=float, default=15.0, help="Density warning threshold per 1,000 words")
    p_ver.add_argument("--pdf-engine", default="pymupdf4llm", choices=["pymupdf4llm", "docling"])
    p_ver.set_defaults(func=cmd_verify)

    p_imp = sub.add_parser("import", help="Upload book + .ann.json or merge .ann.json into an existing book")
    p_imp.add_argument("ann_json", help="Path to .ann.json file")
    p_imp.add_argument("--file", help="Book file (.txt/.md/.pdf/.epub) for one-step upload + merge")
    p_imp.add_argument("--book-id", help="Existing book UUID for merging into an already-uploaded book")
    p_imp.add_argument("--mode", default="novel", choices=["novel", "article"])
    p_imp.add_argument("--title", help="Optional title override when uploading --file")
    p_imp.add_argument("--pdf-engine", default="pymupdf4llm", choices=["pymupdf4llm", "docling"])
    p_imp.add_argument("--server", default="http://localhost:8080")
    p_imp.set_defaults(func=cmd_import)

    p_fb = sub.add_parser("feedback", help="Fetch calibration precision/recall report from server")
    p_fb.add_argument("--book-id", required=True, help="Book UUID")
    p_fb.add_argument("--chapter", type=int, default=None, help="Optional chapter index filter")
    p_fb.add_argument("--server", default="http://localhost:8080")
    p_fb.add_argument("-o", "--output", help="Write full JSON calibration report")
    p_fb.set_defaults(func=cmd_feedback)

    p_lex = sub.add_parser("lexicon", help="Export mastered/dismissed personal lexicon from server")
    p_lex.add_argument("--server", default="http://localhost:8080")
    p_lex.add_argument("-o", "--output", help="Write lexicon JSON")
    p_lex.set_defaults(func=cmd_lexicon)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
