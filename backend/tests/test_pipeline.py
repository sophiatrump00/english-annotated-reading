from __future__ import annotations

import zipfile
from pathlib import Path
from unittest.mock import patch

import fitz

from app.pipeline.epub_compiler import compile_canonical_epub3, extract_chapters_from_epub
from app.pipeline.ingest import clean_pdf_extracted_text, ingest_epub, ingest_pdf, ingest_txt_or_md, ingest_url


def test_txt_and_md_ingestion_and_epub3_compilation(tmp_path):
    md_bytes = (
        "# The Quiet Harbour\n"
        "*By Ada Wren*\n\n"
        "## Chapter 1: Low Tide\n\n"
        "Morning mist drifted over the pier while gulls circled the rusted crane.\n\n"
        "## Chapter 2: High Tide\n\n"
        "By noon the tide returned, lifting every anchored skiff along the quay.\n"
    ).encode("utf-8")

    doc = ingest_txt_or_md(md_bytes, "harbour.md")
    assert doc.title == "The Quiet Harbour"
    assert doc.author == "Ada Wren"
    assert len(doc.chapters) == 2
    assert doc.chapters[0].paragraphs[0].pid == "c01-p001"
    assert doc.chapters[1].paragraphs[0].pid == "c02-p001"

    out_epub = tmp_path / "out.epub"
    _, fp = compile_canonical_epub3(doc, out_epub)
    assert out_epub.is_file()
    assert len(fp) == 64

    with zipfile.ZipFile(out_epub, "r") as zf:
        names = zf.namelist()
        assert names[0] == "mimetype"
        assert zf.getinfo("mimetype").compress_type == zipfile.ZIP_STORED
        assert "META-INF/container.xml" in names
        assert "OEBPS/content.opf" in names
        assert "OEBPS/nav.xhtml" in names
        ch1 = zf.read("OEBPS/chapters/ch01.xhtml").decode("utf-8")
        assert 'data-pid="c01-p001"' in ch1

    extracted = extract_chapters_from_epub(out_epub)
    assert len(extracted) == 2
    assert extracted[0].paragraphs[0].pid == "c01-p001"
    assert "Morning mist drifted" in extracted[0].paragraphs[0].text


def test_pdf_cleaning_repairs_hyphenation_and_strips_headers_footers(tmp_path):
    pages = [
        "Journal of Urban Climate\n\nModern cities rely on impor-\ntant passive cooling.\n\nPage 1 of 2",
        "Journal of Urban Climate\n\nEven during heatwaves, archi-\ntecture shapes comfort.\n\nPage 2 of 2",
    ]
    cleaned = clean_pdf_extracted_text(pages)
    assert "important passive cooling" in cleaned
    assert "architecture shapes comfort" in cleaned
    assert "Journal of Urban Climate" not in cleaned
    assert "Page 1 of 2" not in cleaned

    # Real PDF generation & ingestion via PyMuPDF
    pdf_doc = fitz.open()
    for idx, text in enumerate(
        [
            "Quarterly Review Header\n\nCities require resilient infra-\nstructure for summer peaks.\n\n1",
            "Quarterly Review Header\n\nCourtyard microclimates offer remark-\nable thermal relief.\n\n2",
        ],
        start=1,
    ):
        page = pdf_doc.new_page()
        page.insert_text((72, 72), text, fontsize=11)
    pdf_bytes = pdf_doc.tobytes()
    pdf_doc.close()

    parsed = ingest_pdf(pdf_bytes, "essay.pdf")
    full_text = " ".join(p.text for ch in parsed.chapters for p in ch.paragraphs)
    assert "infrastructure" in full_text
    assert "remarkable" in full_text
    assert "Quarterly Review Header" not in full_text


def test_epub_ingestion_preserves_assets_and_injects_pids(tmp_path):
    # First create a clean EPUB, then re-ingest it via ingest_epub
    raw_txt = b"Sample Book\nBy Author X\n\nChapter 1\n\nFirst sentence here.\n\nSecond sentence there.\n"
    base_doc = ingest_txt_or_md(raw_txt, "sample.txt")
    src_epub = tmp_path / "src.epub"
    compile_canonical_epub3(base_doc, src_epub)

    reingested = ingest_epub(src_epub.read_bytes(), "src.epub")
    assert reingested.original_epub_bytes is not None
    assert len(reingested.chapters) >= 1
    assert reingested.chapters[0].paragraphs[0].pid.startswith("c01-p")


def test_url_ingestion_with_mocked_trafilatura():
    sample_html = """
    <html><head><title>Ocean Currents Essay</title></head>
    <body>
      <article>
        <h1>Ocean Currents Essay</h1>
        <p>Deep Atlantic circulation carries warmth toward northern coasts across centuries.</p>
        <blockquote>Thermal inertia governs how slowly oceans answer atmospheric shifts.</blockquote>
      </article>
    </body></html>
    """
    with patch("app.pipeline.ingest.trafilatura.fetch_url", return_value=sample_html):
        doc = ingest_url("https://example.com/ocean-currents")
    assert doc.source_type == "url"
    assert "Ocean Currents" in doc.title
    assert len(doc.chapters[0].paragraphs) >= 1
    assert "Thermal inertia" in " ".join(p.text for p in doc.chapters[0].paragraphs)
