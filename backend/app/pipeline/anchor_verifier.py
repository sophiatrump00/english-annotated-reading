from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from app.pipeline.models import ParsedChapter

SMART_TRANSLATION = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2014": "--",
        "\u2013": "-",
        "\u00a0": " ",
    }
)


def _normalize_with_map(text: str) -> tuple[str, list[int]]:
    """Normalize smart quotes/whitespace while tracking each char's original index."""
    out_chars: list[str] = []
    idx_map: list[int] = []
    prev_space = False

    for i, ch in enumerate(text):
        mapped = ch.translate(SMART_TRANSLATION)
        if mapped.isspace():
            if not prev_space and out_chars:
                out_chars.append(" ")
                idx_map.append(i)
                prev_space = True
            continue
        prev_space = False
        for mch in mapped:
            out_chars.append(mch)
            idx_map.append(i)

    if out_chars and out_chars[-1] == " ":
        out_chars.pop()
        idx_map.pop()

    return "".join(out_chars), idx_map


def _find_all_occurrences(haystack: str, needle: str) -> list[tuple[int, int, str]]:
    """Return list of (start, end, exact_slice_in_haystack)."""
    if not needle:
        return []
    matches: list[tuple[int, int, str]] = []
    start = 0
    while True:
        idx = haystack.find(needle, start)
        if idx == -1:
            break
        matches.append((idx, idx + len(needle), haystack[idx : idx + len(needle)]))
        start = idx + 1
    if matches:
        return matches

    # Normalized fallback (handles smart quotes / extra whitespace)
    norm_hay, idx_map = _normalize_with_map(haystack)
    norm_needle, _ = _normalize_with_map(needle)
    if not norm_needle:
        return []
    start = 0
    while True:
        idx = norm_hay.find(norm_needle, start)
        if idx == -1:
            break
        orig_start = idx_map[idx]
        orig_end = idx_map[idx + len(norm_needle) - 1] + 1
        matches.append((orig_start, orig_end, haystack[orig_start:orig_end]))
        start = idx + 1
    return matches


def _score_context(haystack: str, start: int, end: int, prefix: str, suffix: str) -> int:
    score = 0
    if prefix:
        actual_pre = haystack[max(0, start - len(prefix) - 8) : start]
        if prefix in actual_pre:
            score += len(prefix) * 3
        else:
            # suffix overlap of prefix
            for k in range(min(len(prefix), len(actual_pre)), 0, -1):
                if actual_pre.endswith(prefix[-k:]):
                    score += k
                    break
    if suffix:
        actual_suf = haystack[end : min(len(haystack), end + len(suffix) + 8)]
        if suffix in actual_suf:
            score += len(suffix) * 3
        else:
            for k in range(min(len(suffix), len(actual_suf)), 0, -1):
                if actual_suf.startswith(suffix[:k]):
                    score += k
                    break
    return score


def resolve_anchor_in_chapters(
    chapters: list[ParsedChapter],
    chapter_index: int | None,
    paragraph_id: str | None,
    exact: str,
    prefix: str = "",
    suffix: str = "",
) -> tuple[int, str, str, str, str, bool] | None:
    """
    Resolve an anchor against canonical chapter text.
    Returns (chapter_index, paragraph_id, exact, prefix, suffix, was_corrected) or None if hallucinated.
    """
    exact_clean = (exact or "").strip()
    if not exact_clean:
        return None

    para_lookup: dict[str, tuple[int, str]] = {}
    for ch in chapters:
        for p in ch.paragraphs:
            para_lookup[p.pid] = (ch.index, p.text)

    candidate_pids: list[str] = []
    if paragraph_id and paragraph_id in para_lookup:
        candidate_pids.append(paragraph_id)

    # Fallback: search within the hinted chapter, then all chapters
    if chapter_index is not None:
        for ch in chapters:
            if ch.index == chapter_index:
                for p in ch.paragraphs:
                    if p.pid not in candidate_pids:
                        candidate_pids.append(p.pid)
    for ch in chapters:
        for p in ch.paragraphs:
            if p.pid not in candidate_pids:
                candidate_pids.append(p.pid)

    best: tuple[int, int, str, int, int, str] | None = None  # (priority, score, pid, ch_idx, start, exact_slice)
    for pid in candidate_pids:
        ch_idx, ptext = para_lookup[pid]
        hits = _find_all_occurrences(ptext, exact_clean)
        if not hits:
            continue
        is_exact_pid = 1 if pid == paragraph_id else 0
        for st, ed, matched_slice in hits:
            ctx_score = _score_context(ptext, st, ed, prefix, suffix)
            cand = (is_exact_pid, ctx_score, pid, ch_idx, st, matched_slice, ed)
            if best is None or (cand[0], cand[1]) > (best[0], best[1]):
                best = cand  # type: ignore[assignment]
        if is_exact_pid and hits:
            break

    if best is None:
        return None

    _, _, pid, ch_idx, st, matched_slice, ed = best  # type: ignore[misc]
    _, ptext = para_lookup[pid]
    real_prefix = ptext[max(0, st - 24) : st]
    real_suffix = ptext[ed : min(len(ptext), ed + 24)]
    corrected = (matched_slice != exact) or (pid != (paragraph_id or "")) or (ch_idx != (chapter_index or 0))
    return ch_idx, pid, matched_slice, real_prefix, real_suffix, corrected


@dataclass
class VerificationResult:
    annotations: list[dict[str, Any]] = field(default_factory=list)
    links: list[dict[str, Any]] = field(default_factory=list)
    total_raw: int = 0
    verified_count: int = 0
    corrected_count: int = 0
    dropped_count: int = 0

    @property
    def pass_rate(self) -> float:
        if self.total_raw == 0:
            return 1.0
        return round(self.verified_count / self.total_raw, 4)

    def summary(self) -> dict[str, Any]:
        return {
            "total_raw": self.total_raw,
            "verified_count": self.verified_count,
            "corrected_count": self.corrected_count,
            "dropped_count": self.dropped_count,
            "pass_rate": self.pass_rate,
        }


def verify_annotations_and_links(
    chapters: list[ParsedChapter],
    raw_annotations: list[dict[str, Any]],
    raw_links: list[dict[str, Any]],
) -> VerificationResult:
    res = VerificationResult()

    for ann in raw_annotations:
        res.total_raw += 1
        resolved = resolve_anchor_in_chapters(
            chapters=chapters,
            chapter_index=ann.get("chapter_index"),
            paragraph_id=ann.get("paragraph_id"),
            exact=ann.get("exact", ""),
            prefix=ann.get("prefix", ""),
            suffix=ann.get("suffix", ""),
        )
        if resolved is None:
            res.dropped_count += 1
            continue

        ch_idx, pid, exact_slice, real_pre, real_suf, corrected = resolved
        if corrected:
            res.corrected_count += 1
        res.verified_count += 1

        clean_ann = dict(ann)
        clean_ann["chapter_index"] = ch_idx
        clean_ann["paragraph_id"] = pid
        clean_ann["exact"] = exact_slice
        clean_ann["prefix"] = real_pre
        clean_ann["suffix"] = real_suf
        res.annotations.append(clean_ann)

    for lnk in raw_links:
        res.total_raw += 1
        from_res = resolve_anchor_in_chapters(
            chapters=chapters,
            chapter_index=lnk.get("from_chapter"),
            paragraph_id=lnk.get("from_pid"),
            exact=lnk.get("from_exact", ""),
            prefix=lnk.get("from_prefix", ""),
            suffix=lnk.get("from_suffix", ""),
        )
        to_res = resolve_anchor_in_chapters(
            chapters=chapters,
            chapter_index=lnk.get("to_chapter"),
            paragraph_id=lnk.get("to_pid"),
            exact=lnk.get("to_exact", ""),
            prefix=lnk.get("to_prefix", ""),
            suffix=lnk.get("to_suffix", ""),
        )
        if from_res is None or to_res is None:
            res.dropped_count += 1
            continue

        f_ch, f_pid, f_exact, f_pre, f_suf, f_corr = from_res
        t_ch, t_pid, t_exact, t_pre, t_suf, t_corr = to_res
        if f_corr or t_corr:
            res.corrected_count += 1
        res.verified_count += 1

        clean_lnk = dict(lnk)
        clean_lnk.update(
            {
                "from_chapter": f_ch,
                "from_pid": f_pid,
                "from_exact": f_exact,
                "from_prefix": f_pre,
                "from_suffix": f_suf,
                "to_chapter": t_ch,
                "to_pid": t_pid,
                "to_exact": t_exact,
                "to_prefix": t_pre,
                "to_suffix": t_suf,
            }
        )
        res.links.append(clean_lnk)

    return res
