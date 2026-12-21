from __future__ import annotations

import io
import re
import zipfile
from collections import Counter
from pathlib import Path
from typing import Iterable
from urllib.parse import urljoin, urlparse

import httpx
import trafilatura
from bs4 import BeautifulSoup
from charset_normalizer import from_bytes
from ebooklib import ITEM_DOCUMENT, epub

from app.pipeline.models import ParsedChapter, ParsedDocument, ParsedImage, ParsedParagraph

CHAPTER_HEADING_RE = re.compile(
    r"^(?:#{1,3}\s+.+|(?:Chapter|CHAPTER|Part|PART|Section|SECTION)\s+(?:\d+|[IVXLCDM]+)\b.*)$"
)
BARE_PAGE_NUM_RE = re.compile(r"^\s*(?:[-–—]?\s*\d{1,4}\s*[-–—]?|Page\s+\d+(?:\s+of\s+\d+)?)\s*$", re.I)


def decode_bytes(raw: bytes) -> str:
    match = from_bytes(raw).best()
    if match is not None:
        return str(match)
    return raw.decode("utf-8", errors="replace")


def _clean_inline_markdown(text: str) -> str:
    # Strip markdown emphasis/links while keeping clean readable text
    text = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"\*([^*]+)\*", r"\1", text)
    return re.sub(r"[ \t]+", " ", text).strip()


def _parse_text_blocks_into_chapters(
    text: str,
    default_title: str,
    source_type: str,
) -> ParsedDocument:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    title = default_title
    author = ""

    # Detect leading H1 or title line
    non_empty_idx = [i for i, ln in enumerate(lines) if ln.strip()]
    start_line = 0
    if non_empty_idx:
        first_i = non_empty_idx[0]
        first = lines[first_i].strip()
        if first.startswith("# "):
            title = _clean_inline_markdown(first[2:].strip()) or default_title
            start_line = first_i + 1
        elif len(first) < 90 and not first.endswith(".") and first_i + 1 < len(lines):
            nxt = lines[first_i + 1].strip()
            if nxt.lower().startswith("by "):
                title = first
                author = nxt[3:].strip()
                start_line = first_i + 2
            elif not CHAPTER_HEADING_RE.match(first) and lines[first_i + 1].strip() == "":
                title = first
                start_line = first_i + 2

    if not author and start_line < len(lines):
        for j in range(start_line, min(start_line + 4, len(lines))):
            cand = lines[j].strip().strip("*")
            if cand.lower().startswith("by ") and len(cand) < 100:
                author = cand[3:].strip()
                start_line = j + 1
                break

    chapters: list[ParsedChapter] = []
    cur_title = "Chapter 1"
    cur_paras: list[tuple[str, str]] = []  # (tag, text)
    buf: list[str] = []

    def flush_para(tag: str = "p") -> None:
        nonlocal buf
        if not buf:
            return
        joined = " ".join(part.strip() for part in buf if part.strip())
        cleaned = _clean_inline_markdown(joined)
        if cleaned:
            cur_paras.append((tag, cleaned))
        buf = []

    def flush_chapter() -> None:
        nonlocal cur_paras
        flush_para()
        if cur_paras:
            ch_idx = len(chapters)
            paragraphs = [
                ParsedParagraph(pid=f"c{ch_idx + 1:02d}-p{p_idx + 1:03d}", tag=tag, text=ptext)
                for p_idx, (tag, ptext) in enumerate(cur_paras)
            ]
            chapters.append(ParsedChapter(index=ch_idx, title=cur_title, paragraphs=paragraphs))
            cur_paras = []

    for raw_ln in lines[start_line:]:
        ln = raw_ln.strip()
        if not ln:
            flush_para()
            continue

        if CHAPTER_HEADING_RE.match(ln):
            heading_text = _clean_inline_markdown(ln.lstrip("#").strip())
            if ln.startswith("### "):
                flush_para()
                cur_paras.append(("h3", heading_text))
                continue
            flush_chapter()
            cur_title = heading_text or f"Chapter {len(chapters) + 1}"
            continue

        if ln.startswith("> "):
            flush_para()
            buf.append(ln[2:].strip())
            flush_para("blockquote")
            continue

        buf.append(ln)

    flush_chapter()

    if not chapters:
        chapters.append(
            ParsedChapter(
                index=0,
                title=title,
                paragraphs=[ParsedParagraph(pid="c01-p001", tag="p", text=text.strip() or title)],
            )
        )

    return ParsedDocument(
        title=title,
        author=author,
        source_type=source_type,
        chapters=chapters,
    )


def ingest_txt_or_md(content_bytes: bytes, filename: str, source_type: str | None = None) -> ParsedDocument:
    ext = Path(filename).suffix.lower().lstrip(".")
    resolved_type = source_type or ("md" if ext in {"md", "markdown"} else "txt")
    text = decode_bytes(content_bytes)
    default_title = Path(filename).stem.replace("_", " ").replace("-", " ").strip() or "Untitled"
    return _parse_text_blocks_into_chapters(text, default_title, resolved_type)


def clean_pdf_extracted_text(pages_text: Iterable[str]) -> str:
    pages = [p.replace("\r\n", "\n").replace("\r", "\n") for p in pages_text]

    # Identify repeated running headers/footers across pages (first/last non-empty lines)
    first_lines: list[str] = []
    last_lines: list[str] = []
    for p in pages:
        non_empty = [ln.strip() for ln in p.split("\n") if ln.strip()]
        if non_empty:
            first_lines.append(non_empty[0])
            last_lines.append(non_empty[-1])

    threshold = max(2, len(pages) // 2) if len(pages) >= 2 else 999
    repeated_headers = {line for line, cnt in Counter(first_lines).items() if cnt >= threshold and len(line) < 90}
    repeated_footers = {line for line, cnt in Counter(last_lines).items() if cnt >= threshold and len(line) < 90}

    cleaned_pages: list[str] = []
    for p in pages:
        out_lines: list[str] = []
        raw_lines = p.split("\n")
        for idx, raw in enumerate(raw_lines):
            stripped = raw.strip()
            if not stripped:
                out_lines.append("")
                continue
            if BARE_PAGE_NUM_RE.match(stripped):
                continue
            if stripped in repeated_headers or stripped in repeated_footers:
                continue
            out_lines.append(raw)
        page_joined = "\n".join(out_lines)
        # Repair cross-line hyphenation: impor-\ntant -> important
        page_joined = re.sub(r"([A-Za-z])-\s*\n\s*([a-z])", r"\1\2", page_joined)
        cleaned_pages.append(page_joined)

    combined = "\n\n".join(cleaned_pages)
    combined = re.sub(r"([A-Za-z])-\s*\n\s*([a-z])", r"\1\2", combined)
    return combined


def ingest_pdf(content_bytes: bytes, filename: str, engine: str = "pymupdf4llm") -> ParsedDocument:
    default_title = Path(filename).stem.replace("_", " ").replace("-", " ").strip() or "PDF Document"
    pages_text: list[str] = []

    if engine == "docling":
        try:
            import tempfile
            from docling.document_converter import DocumentConverter  # type: ignore

            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=True) as tmp:
                tmp.write(content_bytes)
                tmp.flush()
                converter = DocumentConverter()
                res = converter.convert(tmp.name)
                md_text = res.document.export_to_markdown()
                pages_text = [md_text]
        except Exception:
            # Fallback smoothly to pymupdf4llm if docling extra isn't installed
            engine = "pymupdf4llm"

    if engine != "docling":
        import fitz  # PyMuPDF
        import pymupdf4llm

        doc = fitz.open(stream=content_bytes, filetype="pdf")
        hyphen_pairs: list[tuple[str, str]] = []
        try:
            for page in doc:
                raw_txt = page.get_text("text")
                hyphen_pairs.extend(re.findall(r"\b([A-Za-z]{2,})-\s*\n\s*([a-z]{2,})\b", raw_txt))

            page_chunks = pymupdf4llm.to_markdown(doc, page_chunks=True)
            if isinstance(page_chunks, list) and page_chunks:
                pages_text = [chunk.get("text", "") for chunk in page_chunks]
            else:
                pages_text = [page.get_text("text") for page in doc]
        finally:
            doc.close()

        cleaned = clean_pdf_extracted_text(pages_text)
        for left, right in hyphen_pairs:
            cleaned = re.sub(
                rf"\b{re.escape(left)}(?:-\s*|\s+){re.escape(right)}\b",
                f"{left}{right}",
                cleaned,
            )
        return _parse_text_blocks_into_chapters(cleaned, default_title, "pdf")

    cleaned = clean_pdf_extracted_text(pages_text)
    return _parse_text_blocks_into_chapters(cleaned, default_title, "pdf")


def ingest_url(url: str, title_override: str | None = None) -> ParsedDocument:
    downloaded = trafilatura.fetch_url(url)
    html_raw = downloaded
    if not html_raw:
        resp = httpx.get(url, timeout=20.0, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"})
        resp.raise_for_status()
        html_raw = resp.text

    extracted_xml = trafilatura.extract(
        html_raw,
        output_format="xml",
        include_formatting=True,
        include_images=True,
    )
    meta = trafilatura.extract_metadata(html_raw)
    title = title_override or (meta.title if meta and meta.title else "") or urlparse(url).netloc or "Web Article"
    author = (meta.author if meta and meta.author else "") or ""

    paragraphs: list[ParsedParagraph] = []
    images: list[ParsedImage] = []

    if extracted_xml:
        soup = BeautifulSoup(extracted_xml, "xml")
        p_idx = 0
        for node in soup.find_all(["head", "p", "quote", "item", "graphic"]):
            if node.name == "graphic":
                src = node.get("src") or ""
                if src:
                    try:
                        img_url = urljoin(url, src)
                        img_resp = httpx.get(img_url, timeout=8.0, follow_redirects=True)
                        if img_resp.status_code == 200 and img_resp.headers.get("content-type", "").startswith("image/"):
                            ext = img_resp.headers["content-type"].split("/")[-1].split(";")[0]
                            images.append(
                                ParsedImage(
                                    filename=f"img_{len(images) + 1}.{ext}",
                                    media_type=img_resp.headers["content-type"].split(";")[0],
                                    content=img_resp.content,
                                )
                            )
                    except Exception:
                        pass
                continue
            txt = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
            if not txt:
                continue
            p_idx += 1
            tag = "h3" if node.name == "head" else ("blockquote" if node.name == "quote" else "p")
            paragraphs.append(ParsedParagraph(pid=f"c01-p{p_idx:03d}", tag=tag, text=txt))
    else:
        plain = trafilatura.extract(html_raw) or ""
        if plain:
            return _parse_text_blocks_into_chapters(plain, title, "url")
        soup = BeautifulSoup(html_raw, "lxml")
        for idx, p in enumerate(soup.find_all(["p", "h2", "h3", "blockquote"]), start=1):
            txt = re.sub(r"\s+", " ", p.get_text(" ", strip=True)).strip()
            if txt:
                paragraphs.append(ParsedParagraph(pid=f"c01-p{idx:03d}", tag=p.name, text=txt))

    if not paragraphs:
        raise ValueError(f"Could not extract readable text from URL: {url}")

    return ParsedDocument(
        title=title,
        author=author,
        source_type="url",
        chapters=[ParsedChapter(index=0, title=title, paragraphs=paragraphs)],
        images=images,
    )


def ingest_epub(content_bytes: bytes, filename: str) -> ParsedDocument:
    """
    Parse existing EPUB, extract chapters/paragraphs, and inject deterministic data-pid
    attributes into XHTML spine documents while preserving original styling, images, and fonts.
    """
    book = epub.read_epub(io.BytesIO(content_bytes))
    titles = book.get_metadata("DC", "title")
    creators = book.get_metadata("DC", "creator")
    title = titles[0][0] if titles else Path(filename).stem
    author = creators[0][0] if creators else ""

    # Map spine hrefs in reading order
    doc_items = {item.get_name(): item for item in book.get_items_of_type(ITEM_DOCUMENT)}
    ordered_names: list[str] = []
    for spine_entry in book.spine:
        item_id = spine_entry[0] if isinstance(spine_entry, tuple) else spine_entry
        item = book.get_item_with_id(item_id)
        if item and item.get_name() in doc_items:
            ordered_names.append(item.get_name())
    for name in doc_items:
        if name not in ordered_names:
            ordered_names.append(name)

    chapters: list[ParsedChapter] = []
    pid_updates: dict[str, bytes] = {}

    for name in ordered_names:
        item = doc_items[name]
        raw_html = item.get_content().decode("utf-8", errors="replace")
        soup = BeautifulSoup(raw_html, "xml")
        body = soup.body
        if body is None:
            soup = BeautifulSoup(raw_html, "lxml")
            body = soup.body
        if body is None:
            continue

        # Skip pure nav documents (must stay aligned with extract_chapters_from_epub)
        if body.find("nav", attrs={"epub:type": "toc"}) and not body.find(attrs={"data-pid": True}):
            continue

        blocks = body.find_all(["p", "blockquote", "h1", "h2", "h3", "li"])
        # Filter to leaf-ish blocks with real text
        paragraphs: list[ParsedParagraph] = []
        ch_idx = len(chapters)
        ch_title = ""
        p_counter = 0

        for blk in blocks:
            # Skip wrapper elements that contain other selected blocks
            if blk.find(["p", "blockquote", "h1", "h2", "h3"]):
                continue
            txt = re.sub(r"\s+", " ", blk.get_text(" ", strip=True)).strip()
            if not txt:
                continue
            if blk.name in {"h1", "h2"} and not ch_title:
                ch_title = txt
            p_counter += 1
            pid = blk.get("data-pid") or f"c{ch_idx + 1:02d}-p{p_counter:03d}"
            blk["data-pid"] = pid
            if not blk.get("id"):
                blk["id"] = pid
            paragraphs.append(ParsedParagraph(pid=pid, tag=blk.name, text=txt))

        if not paragraphs:
            continue

        body["data-chapter-index"] = str(ch_idx)
        chapters.append(
            ParsedChapter(
                index=ch_idx,
                title=ch_title or f"Section {ch_idx + 1}",
                paragraphs=paragraphs,
            )
        )
        pid_updates[name] = str(soup).encode("utf-8")

    # Patch the original EPUB zip in-place cleanly, preserving all CSS/fonts/images/OPF
    out_buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(content_bytes), "r") as zin, zipfile.ZipFile(out_buf, "w") as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            # Match either exact path or OPF relative suffix
            matched_key = next(
                (k for k in pid_updates if info.filename == k or info.filename.endswith("/" + k)),
                None,
            )
            if matched_key:
                data = pid_updates[matched_key]
            compress_type = zipfile.ZIP_STORED if info.filename == "mimetype" else zipfile.ZIP_DEFLATED
            zout.writestr(info, data, compress_type=compress_type)

    return ParsedDocument(
        title=title,
        author=author,
        source_type="epub",
        chapters=chapters,
        original_epub_bytes=out_buf.getvalue(),
    )
