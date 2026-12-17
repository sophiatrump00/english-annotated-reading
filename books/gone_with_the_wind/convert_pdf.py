#!/usr/bin/env python3
from __future__ import annotations

import re
from pathlib import Path

import fitz

ROMAN_MAP = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}


def roman_to_int(s: str) -> int:
    total = 0
    prev = 0
    for ch in reversed(s.upper()):
        val = ROMAN_MAP[ch]
        if val < prev:
            total -= val
        else:
            total += val
        prev = val
    return total


CHAPTER_RE = re.compile(r"^CHAPTER\s+([IVXLCDM]+)\s*$")
PART_RE = re.compile(r"^PART\s+(ONE|TWO|THREE|FOUR|FIVE)\s*$")
HEADER_NOISE = {
    "GONE WITH THE WIND",
    "Margaret Mitchell (1900-1949)",
}


def extract_page_paragraphs(page: fitz.Page) -> list[tuple[str, bool, float, float]]:
    """
    Return list of (paragraph_text, ends_at_right_margin, last_x1, page_max_x1)
    by grouping lines via vertical gaps and block boundaries.
    """
    d = page.get_text("dict")
    raw_lines: list[tuple[tuple[float, float, float, float], str]] = []
    for blk in d.get("blocks", []):
        if blk.get("type") != 0:
            continue
        for ln in blk.get("lines", []):
            txt = "".join(sp.get("text", "") for sp in ln.get("spans", []))
            txt = txt.replace("\xa0", " ").strip()
            if txt:
                raw_lines.append((tuple(ln["bbox"]), txt))

    if not raw_lines:
        return []

    page_max_x1 = max(bbox[2] for bbox, _ in raw_lines)
    # Estimate typical line height
    heights = [bbox[3] - bbox[1] for bbox, _ in raw_lines if (bbox[3] - bbox[1]) > 0]
    median_h = sorted(heights)[len(heights) // 2] if heights else 12.0

    groups: list[list[tuple[tuple[float, float, float, float], str]]] = []
    cur: list[tuple[tuple[float, float, float, float], str]] = []
    for bbox, txt in raw_lines:
        if txt in HEADER_NOISE or PART_RE.match(txt):
            if cur:
                groups.append(cur)
                cur = []
            continue
        if CHAPTER_RE.match(txt):
            if cur:
                groups.append(cur)
                cur = []
            groups.append([(bbox, txt)])
            continue
        if not cur:
            cur = [(bbox, txt)]
            continue
        prev_bbox, _ = cur[-1]
        gap = bbox[1] - prev_bbox[3]
        # Blank line / paragraph gap is noticeably larger than intra-paragraph line spacing
        if gap > median_h * 0.65:
            groups.append(cur)
            cur = [(bbox, txt)]
        else:
            cur.append((bbox, txt))
    if cur:
        groups.append(cur)

    result: list[tuple[str, bool, float, float]] = []
    for grp in groups:
        last_bbox = grp[-1][0]
        joined_lines: list[str] = []
        for _, line_txt in grp:
            clean_ln = re.sub(r"[ \t]+", " ", line_txt).strip()
            if joined_lines and joined_lines[-1].endswith("-") and not joined_lines[-1].endswith("--"):
                if clean_ln and clean_ln[0].islower():
                    joined_lines[-1] = joined_lines[-1][:-1] + clean_ln
                    continue
            joined_lines.append(clean_ln)
        para_text = " ".join(joined_lines)
        para_text = re.sub(r"[ \t]+", " ", para_text).strip()
        ends_near_margin = last_bbox[2] >= page_max_x1 * 0.90
        result.append((para_text, ends_near_margin, last_bbox[2], page_max_x1))
    return result


def should_merge_across_page(
    prev_text: str,
    prev_near_margin: bool,
    next_text: str,
) -> bool:
    if CHAPTER_RE.match(prev_text) or CHAPTER_RE.match(next_text):
        return False
    if not prev_text or not next_text:
        return False
    # Next starts lowercase -> definite continuation
    if next_text[0].islower():
        return True
    # Previous does not end with terminal sentence punctuation -> continuation
    if not re.search(r'[.!?]["\'\u201d\u2019]?$', prev_text):
        return True
    # Previous ends with closing quote and next is narration (no opening quote) -> new paragraph
    if prev_text.endswith('"') and not next_text.startswith('"'):
        return False
    return prev_near_margin


def convert_pdf_to_markdown(pdf_path: Path, out_md_path: Path) -> None:
    doc = fitz.open(str(pdf_path))
    all_paras: list[tuple[str, bool]] = []

    for page in doc:
        page_items = extract_page_paragraphs(page)
        for idx_in_page, (text, near_margin, _, _) in enumerate(page_items):
            if all_paras and idx_in_page == 0:
                prev_text, prev_near_margin = all_paras[-1]
                if should_merge_across_page(prev_text, prev_near_margin, text):
                    if prev_text.endswith("-") and not prev_text.endswith("--") and text[0].islower():
                        all_paras[-1] = (prev_text[:-1] + text, near_margin)
                    else:
                        all_paras[-1] = (prev_text + " " + text, near_margin)
                    continue
            all_paras.append((text, near_margin))

    md_lines = ["# Gone with the Wind", "by Margaret Mitchell", ""]
    chapter_count = 0
    for text, _ in all_paras:
        m = CHAPTER_RE.match(text)
        if m:
            ch_num = roman_to_int(m.group(1))
            chapter_count += 1
            md_lines.append(f"## Chapter {ch_num}")
            md_lines.append("")
        else:
            md_lines.append(text)
            md_lines.append("")

    out_md_path.write_text("\n".join(md_lines), encoding="utf-8")
    total_words = sum(len(t.split()) for t, _ in all_paras if not CHAPTER_RE.match(t))
    print(f"Converted {len(doc)} pages -> {chapter_count} chapters, {len(all_paras)} blocks, ~{total_words} words -> {out_md_path}")


if __name__ == "__main__":
    base = Path(__file__).resolve().parent
    convert_pdf_to_markdown(base / "gone_with_the_wind.pdf", base / "gone_with_the_wind.md")
