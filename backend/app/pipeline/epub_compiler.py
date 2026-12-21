from __future__ import annotations

import hashlib
import html
import re
import uuid
import zipfile
from pathlib import Path

from bs4 import BeautifulSoup
from ebooklib import ITEM_DOCUMENT, epub

from app.pipeline.models import ParsedChapter, ParsedDocument, ParsedParagraph

BASE_CSS = """
body {
  font-family: Georgia, "Charter", "Iowan Old Style", serif;
  line-height: 1.95;
  margin: 0 auto;
  padding: 1.2rem 1.4rem;
  max-width: 66ch;
}
h1, h2, h3 {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  line-height: 1.35;
  margin-top: 1.5em;
  margin-bottom: 0.6em;
}
p, blockquote {
  margin: 0 0 1.15em 0;
}
blockquote {
  padding-left: 1em;
  border-left: 2px solid rgba(120, 120, 120, 0.35);
  font-style: italic;
}
"""


def _render_chapter_xhtml(chapter: ParsedChapter, book_title: str) -> bytes:
    parts = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">',
        "<head>",
        f"  <title>{html.escape(chapter.title or book_title)}</title>",
        '  <link rel="stylesheet" type="text/css" href="../styles/base.css" />',
        "</head>",
        "<body>",
        f'  <section data-chapter-index="{chapter.index}">',
        f"    <h2>{html.escape(chapter.title)}</h2>",
    ]
    for para in chapter.paragraphs:
        tag = para.tag if para.tag in {"p", "blockquote", "h3"} else "p"
        safe_txt = html.escape(para.text)
        parts.append(f'    <{tag} id="{para.pid}" data-pid="{para.pid}">{safe_txt}</{tag}>')
    parts.extend(["  </section>", "</body>", "</html>"])
    return "\n".join(parts).encode("utf-8")


def _render_nav_xhtml(chapters: list[ParsedChapter], book_title: str) -> bytes:
    items = "\n".join(
        f'      <li><a href="chapters/ch{ch.index + 1:02d}.xhtml">{html.escape(ch.title)}</a></li>'
        for ch in chapters
    )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">\n'
        f"<head><title>{html.escape(book_title)}</title></head>\n"
        "<body>\n"
        '  <nav epub:type="toc" id="toc">\n'
        f"    <h1>{html.escape(book_title)}</h1>\n"
        f"    <ol>\n{items}\n    </ol>\n"
        "  </nav>\n"
        "</body>\n"
        "</html>\n"
    ).encode("utf-8")


def _render_content_opf(doc: ParsedDocument, book_uuid: str) -> bytes:
    manifest_items = [
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="css" href="styles/base.css" media-type="text/css"/>',
    ]
    spine_items: list[str] = []
    for ch in doc.chapters:
        cid = f"ch{ch.index + 1:02d}"
        manifest_items.append(
            f'<item id="{cid}" href="chapters/{cid}.xhtml" media-type="application/xhtml+xml"/>'
        )
        spine_items.append(f'<itemref idref="{cid}"/>')
    for idx, img in enumerate(doc.images, start=1):
        manifest_items.append(
            f'<item id="img{idx}" href="images/{html.escape(img.filename)}" media-type="{html.escape(img.media_type)}"/>'
        )

    manifest_xml = "\n    ".join(manifest_items)
    spine_xml = "\n    ".join(spine_items)
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">\n'
        '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        f'    <dc:identifier id="uid">urn:uuid:{book_uuid}</dc:identifier>\n'
        f"    <dc:title>{html.escape(doc.title)}</dc:title>\n"
        f"    <dc:creator>{html.escape(doc.author or 'Unknown')}</dc:creator>\n"
        "    <dc:language>en</dc:language>\n"
        '    <meta property="dcterms:modified">2026-12-14T00:00:00Z</meta>\n'
        "  </metadata>\n"
        f"  <manifest>\n    {manifest_xml}\n  </manifest>\n"
        f"  <spine>\n    {spine_xml}\n  </spine>\n"
        "</package>\n"
    ).encode("utf-8")


def compute_document_fingerprint(chapters: list[ParsedChapter]) -> str:
    h = hashlib.sha256()
    for ch in chapters:
        h.update(ch.title.encode("utf-8"))
        for p in ch.paragraphs:
            h.update(p.pid.encode("utf-8"))
            h.update(p.text.encode("utf-8"))
    return h.hexdigest()


def compile_canonical_epub3(doc: ParsedDocument, output_path: Path) -> tuple[Path, str]:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fingerprint = compute_document_fingerprint(doc.chapters)

    if doc.original_epub_bytes is not None:
        output_path.write_bytes(doc.original_epub_bytes)
        return output_path, fingerprint

    book_uuid = str(uuid.uuid4())
    container_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        "  <rootfiles>\n"
        '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n'
        "  </rootfiles>\n"
        "</container>\n"
    ).encode("utf-8")

    with zipfile.ZipFile(output_path, "w") as zf:
        # EPUB3 spec requires mimetype as first entry, uncompressed
        zf.writestr("mimetype", b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr("META-INF/container.xml", container_xml, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/content.opf", _render_content_opf(doc, book_uuid), compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/nav.xhtml", _render_nav_xhtml(doc.chapters, doc.title), compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/styles/base.css", BASE_CSS.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)
        for ch in doc.chapters:
            zf.writestr(
                f"OEBPS/chapters/ch{ch.index + 1:02d}.xhtml",
                _render_chapter_xhtml(ch, doc.title),
                compress_type=zipfile.ZIP_DEFLATED,
            )
        for img in doc.images:
            zf.writestr(f"OEBPS/images/{img.filename}", img.content, compress_type=zipfile.ZIP_DEFLATED)

    return output_path, fingerprint


def build_epub_section_map(epub_path: Path) -> dict[str, object]:
    """
    Build deterministic mapping between OPF spine indices (used by foliate-js)
    and logical chapter indices (used by annotations/links/study-pack).
    Skips pure nav documents and empty/image-only cover sections.
    """
    book = epub.read_epub(str(epub_path))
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

    spine_to_chapter: dict[str, int] = {}
    chapter_to_spine: dict[str, int] = {}
    logical_idx = 0
    for spine_idx, name in enumerate(ordered_names):
        item = doc_items[name]
        raw = item.get_content().decode("utf-8", errors="replace")
        soup = BeautifulSoup(raw, "xml")
        body = soup.body
        if body is None:
            soup = BeautifulSoup(raw, "lxml")
            body = soup.body
        if body is None:
            continue

        # Skip pure nav documents
        if body.find("nav", attrs={"epub:type": "toc"}) and not body.find(attrs={"data-pid": True}):
            continue

        has_text = False
        tagged_nodes = body.find_all(attrs={"data-pid": True})
        if tagged_nodes:
            for node in tagged_nodes:
                if re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip():
                    has_text = True
                    break
        else:
            for blk in body.find_all(["p", "blockquote", "h3", "li"]):
                if blk.find(["p", "blockquote", "h3"]):
                    continue
                if re.sub(r"\s+", " ", blk.get_text(" ", strip=True)).strip():
                    has_text = True
                    break

        if has_text:
            spine_to_chapter[str(spine_idx)] = logical_idx
            chapter_to_spine[str(logical_idx)] = spine_idx
            logical_idx += 1

    return {
        "spine_count": len(ordered_names),
        "logical_chapter_count": logical_idx,
        "spine_to_chapter": spine_to_chapter,
        "chapter_to_spine": chapter_to_spine,
    }


def extract_chapters_from_epub(epub_path: Path) -> list[ParsedChapter]:
    book = epub.read_epub(str(epub_path))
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
    for name in ordered_names:
        item = doc_items[name]
        raw = item.get_content().decode("utf-8", errors="replace")
        soup = BeautifulSoup(raw, "xml")
        body = soup.body
        if body is None:
            soup = BeautifulSoup(raw, "lxml")
            body = soup.body
        if body is None:
            continue

        # Skip pure nav documents
        if body.find("nav", attrs={"epub:type": "toc"}) and not body.find(attrs={"data-pid": True}):
            continue

        ch_idx = len(chapters)
        h = body.find(["h1", "h2"])
        ch_title = re.sub(r"\s+", " ", h.get_text(" ", strip=True)).strip() if h else f"Chapter {ch_idx + 1}"

        paragraphs: list[ParsedParagraph] = []
        tagged_nodes = body.find_all(attrs={"data-pid": True})
        if tagged_nodes:
            for node in tagged_nodes:
                txt = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
                if txt:
                    paragraphs.append(ParsedParagraph(pid=node["data-pid"], tag=node.name, text=txt))
        else:
            p_num = 0
            for blk in body.find_all(["p", "blockquote", "h3", "li"]):
                if blk.find(["p", "blockquote", "h3"]):
                    continue
                txt = re.sub(r"\s+", " ", blk.get_text(" ", strip=True)).strip()
                if txt:
                    p_num += 1
                    paragraphs.append(
                        ParsedParagraph(pid=f"c{ch_idx + 1:02d}-p{p_num:03d}", tag=blk.name, text=txt)
                    )

        if paragraphs:
            chapters.append(ParsedChapter(index=ch_idx, title=ch_title, paragraphs=paragraphs))

    return chapters
