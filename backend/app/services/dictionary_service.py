"""
Unified online EN->ZH dictionary, morphology, etymology & word-family service.

Policy (READING_UPGRADE_PLAN.md):
- ZERO local offline dictionary database (no ECDICT, MDX, SQLite, or dict_cache.json disk persistence).
- In-flight request coalescing + optional short-TTL in-memory cache only (never persisted to disk).
- External dictionary calls receive ONLY the queried term or lemma — never book text or user notes.
- AI context explanation runs ONLY when explicitly requested via modules=["ai_context"] and enabled,
  always labelled as "AI 解释" (never masquerading as dictionary text).
- Never fabricates etymology/morphology; missing reliable data returns status="empty" with external links.
"""
from __future__ import annotations

import asyncio
import json
import re
import time
from typing import Any
from urllib.parse import quote
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import Annotation

VOCAB_CATS = ("vocab", "idiom", "nuance")
USER_AGENT = "EnglishAnnotatedReading/0.3 (https://github.com/sophiatrump00/english-annotated-reading)"

# Short-lived in-memory cache ONLY (never persisted to disk)
_TTL_SECONDS = 600.0
_MEM_TTL_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_IN_FLIGHT: dict[str, asyncio.Task[dict[str, Any]]] = {}


def _mem_get(key: str) -> dict[str, Any] | None:
    entry = _MEM_TTL_CACHE.get(key)
    if not entry:
        return None
    ts, val = entry
    if time.monotonic() - ts > _TTL_SECONDS:
        _MEM_TTL_CACHE.pop(key, None)
        return None
    return val


def _mem_set(key: str, val: dict[str, Any]) -> None:
    if len(_MEM_TTL_CACHE) > 256:
        oldest = min(_MEM_TTL_CACHE.items(), key=lambda kv: kv[1][0])[0]
        _MEM_TTL_CACHE.pop(oldest, None)
    _MEM_TTL_CACHE[key] = (time.monotonic(), val)


def clean_term(raw: str) -> str:
    return re.sub(r"^[^A-Za-z]+|[^A-Za-z'\- ]+$", "", (raw or "").strip()).strip()


def is_long_sentence(text: str) -> bool:
    clean = (text or "").strip()
    if not clean:
        return True
    words = [w for w in clean.split() if w]
    return len(words) > 4 or len(clean) > 48 or bool(re.search(r"[.!?].+\S", clean))


def build_external_links(term: str) -> dict[str, str]:
    clean = clean_term(term)
    if not clean or is_long_sentence(clean):
        return {}
    slug_hyphen = re.sub(r"\s+", "-", clean.lower())
    enc = quote(clean)
    return {
        "oxford": f"https://www.oxfordlearnersdictionaries.com/definition/english/{quote(slug_hyphen)}",
        "collins": f"https://www.collinsdictionary.com/dictionary/english/{quote(slug_hyphen)}",
        "cambridge": f"https://dictionary.cambridge.org/dictionary/english-chinese-simplified/{quote(slug_hyphen)}",
        "longman": f"https://www.ldoceonline.com/dictionary/{quote(slug_hyphen)}",
        "merriam_webster": f"https://www.merriam-webster.com/dictionary/{enc}",
        "etymonline": f"https://www.etymonline.com/search?q={enc}",
        "wiktionary": f"https://en.wiktionary.org/wiki/{quote(clean.replace(' ', '_'))}",
    }


def _candidate_lemmas(term: str) -> list[str]:
    low = clean_term(term).lower()
    if not low or " " in low:
        return []
    cands: list[str] = []

    def _add(w: str) -> None:
        if w and w != low and len(w) >= 2 and w not in cands:
            cands.append(w)

    if low.endswith("ies") and len(low) > 4:
        _add(low[:-3] + "y")
    if low.endswith("es") and len(low) > 3:
        _add(low[:-2])
        _add(low[:-1])
    if low.endswith("s") and not low.endswith("ss") and len(low) > 3:
        _add(low[:-1])
    if low.endswith("ied") and len(low) > 4:
        _add(low[:-3] + "y")
    if low.endswith("ed") and len(low) > 4:
        stem = low[:-2]
        _add(stem)
        _add(low[:-1])
        if len(stem) >= 3 and stem[-1] == stem[-2]:
            _add(stem[:-1])
    if low.endswith("ing") and len(low) > 5:
        stem = low[:-3]
        _add(stem)
        _add(stem + "e")
        if len(stem) >= 3 and stem[-1] == stem[-2]:
            _add(stem[:-1])
    if low.endswith("er") and len(low) > 4:
        _add(low[:-2])
        _add(low[:-1])
    if low.endswith("est") and len(low) > 5:
        _add(low[:-3])
        _add(low[:-2])
    return cands


def _has_chinese(text: str) -> bool:
    return bool(text and re.search(r"[\u4e00-\u9fff]", text))


try:
    import zhconv as _zhconv  # type: ignore[import-untyped]
except Exception:
    _zhconv = None


def _to_simplified(text: str) -> str:
    """Convert Traditional Chinese to Simplified Chinese (`zh-cn`) with graceful fallback."""
    if not text or _zhconv is None:
        return text
    try:
        return _zhconv.convert(text, "zh-cn")
    except Exception:
        return text


def _merge_zh_glosses(target: list[dict[str, Any]], incoming: list[dict[str, Any]], limit: int = 8) -> None:
    seen = {
        re.sub(r"[\s、，,；;。]", "", str(g.get("gloss") or ""))
        for g in target
        if g.get("gloss")
    }
    for item in incoming:
        if len(target) >= limit:
            break
        gloss_s = _to_simplified(str(item.get("gloss") or "").strip())
        if not gloss_s or not _has_chinese(gloss_s):
            continue
        norm = re.sub(r"[\s、，,；;。]", "", gloss_s)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        target.append({**item, "gloss": gloss_s})


ZH_WIKT_POS_MAP: dict[str, str] = {
    "名词": "noun",
    "名詞": "noun",
    "动词": "verb",
    "動詞": "verb",
    "形容词": "adjective",
    "形容詞": "adjective",
    "副词": "adverb",
    "副詞": "adverb",
    "代词": "pronoun",
    "代詞": "pronoun",
    "介词": "preposition",
    "介詞": "preposition",
    "连词": "conjunction",
    "連詞": "conjunction",
    "感叹词": "interjection",
    "感嘆詞": "interjection",
    "短语": "phrase",
    "短語": "phrase",
    "习语": "idiom",
    "習語": "idiom",
    "专有名词": "proper noun",
    "專有名詞": "proper noun",
}


def _parse_zh_wiktionary_page(term: str, wikitext: str) -> list[dict[str, Any]]:
    """Parse English section definitions from zh.wiktionary.org into Simplified Chinese glosses."""
    m = re.search(r"^==\s*英[语語]\s*==\s*$", wikitext, re.MULTILINE)
    if not m:
        return []
    rest = wikitext[m.end() :]
    nxt = re.search(r"^==[^=].*?==\s*$", rest, re.MULTILINE)
    en_sec = rest[: nxt.start()] if nxt else rest

    current_pos = ""
    glosses: list[dict[str, Any]] = []
    seen: set[str] = set()
    skip_markers = (
        "{{present participle of",
        "{{past of",
        "{{past participle of",
        "{{plural of",
        "{{third-person singular",
        "{{en-third-person",
        "{{form of",
        "{{inflection of",
    )

    for line in en_sec.splitlines():
        s = line.strip()
        if not s:
            continue
        hm = re.match(r"^(={3,5})\s*(.+?)\s*\1$", s)
        if hm:
            title = hm.group(2).strip()
            mapped = ZH_WIKT_POS_MAP.get(title)
            if mapped:
                current_pos = mapped
            elif len(hm.group(1)) <= 3 and any(k in title for k in ("詞源", "词源", "發音", "发音", "異序", "异序")):
                current_pos = ""
            continue
        # Match "# ..." and "#[[...]]", skipping "#:", "#*", "##"
        if s.startswith("#") and not s.startswith(("#:", "#*", "##")):
            raw_def = s[1:].strip()
            if not raw_def or any(mk in raw_def.lower() for mk in skip_markers):
                continue
            cleaned = _strip_wikitext_inline(raw_def)
            cleaned = re.sub(r"^\s*[（(][^)）]{1,12}[)）]\s*", "", cleaned).strip(" ；;，,")
            cleaned = _to_simplified(cleaned)
            if not cleaned or not _has_chinese(cleaned) or len(cleaned) > 64:
                continue
            key = f"{current_pos}:{cleaned}"
            if key in seen:
                continue
            seen.add(key)
            glosses.append(
                {
                    "pos": current_pos,
                    "gloss": cleaned,
                    "sense_en": "",
                    "source": "中文维基词典 (CC BY-SA)",
                }
            )
            if len(glosses) >= 6:
                break
    return glosses


WIKT_LANG_ZH: dict[str, str] = {
    "enm": "中古英语",
    "ang": "古英语",
    "frm": "中古法语",
    "fro": "古法语",
    "fr": "法语",
    "la": "拉丁语",
    "grc": "古希腊语",
    "el": "希腊语",
    "dum": "中古荷兰语",
    "nl": "荷兰语",
    "de": "德语",
    "gmh": "中古高地德语",
    "goh": "古高地德语",
    "non": "古诺尔斯语",
    "es": "西班牙语",
    "it": "意大利语",
    "pt": "葡萄牙语",
    "ine-pro": "原始印欧语",
    "gem-pro": "原始日耳曼语",
}


def _strip_wikitext_inline(text: str) -> str:
    s = text
    # Remove <ref>...</ref> and self-closing <ref .../> FIRST
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.DOTALL)
    s = re.sub(r"<ref[^>]*/?>", "", s)
    # {{l|en|word}} / {{m|en|word||gloss}}
    def _rep_link(m: re.Match[str]) -> str:
        parts = m.group(1).split("|")
        if len(parts) >= 3 and parts[2]:
            return parts[2]
        return parts[-1] if parts else ""

    def _rep_etyl_src(m: re.Match[str]) -> str:
        lang_code = m.group(1).strip()
        lang_zh = WIKT_LANG_ZH.get(lang_code, lang_code)
        word = m.group(2).strip()
        gloss = (m.group(3) or "").strip()
        out = f"{lang_zh} {word}".strip()
        if gloss:
            out += f"（“{gloss}”）"
        return out

    s = re.sub(r"\{\{(?:l|m|m\+|cog|ncog|ll)\|([^}]+)\}\}", _rep_link, s)
    s = re.sub(r"\{\{gloss\|([^}|]+)[^}]*\}\}", r"(\1)", s)
    s = re.sub(r"\{\{q\|([^}|]+)[^}]*\}\}", r"[\1]", s)
    s = re.sub(r"\{\{qualifier\|([^}|]+)[^}]*\}\}", r"[\1]", s)
    s = re.sub(r"\{\{lb\|[^|]+\|([^}]+)\}\}", lambda m: f"({m.group(1).replace('|', ', ')})", s)
    s = re.sub(
        r"\{\{(?:der|bor|inh|etyl)\|[^|]+\|([^|]+)\|([^}|]*)(?:\|[^|}]*)?(?:\|([^}|]*))?[^}]*\}\}",
        _rep_etyl_src,
        s,
    )
    s = re.sub(r"\{\{(?:affix|af|prefix|pre|suffix|suf|confix)\|[^|]+\|([^}]+)\}\}", lambda m: " + ".join(p for p in m.group(1).split("|") if "=" not in p), s)
    s = re.sub(r"\{\{(?:root|senseid|rfclarify|rfe|cite-[^}]+|defdate|quote-[^}]+)[^}]*\}\}", "", s)
    s = re.sub(r"\{\{taxlink\|([^|]+)[^}]*\}\}", r"\1", s)
    s = re.sub(r"\{\{[^}]+\}\}", "", s)
    # [[target|label]] -> label
    s = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", s)
    s = re.sub(r"''+", "", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _extract_english_section(wikitext: str) -> str:
    m = re.search(r"^==English==\s*$", wikitext, re.MULTILINE)
    if not m:
        return ""
    rest = wikitext[m.end() :]
    nxt = re.search(r"^==[^=].*?==\s*$", rest, re.MULTILINE)
    return rest[: nxt.start()] if nxt else rest


def _parse_wiktionary_page(term: str, wikitext: str, modules: set[str]) -> dict[str, Any]:
    en_sec = _extract_english_section(wikitext)
    if not en_sec:
        return {}

    source_url = f"https://en.wiktionary.org/wiki/{quote(term.replace(' ', '_'))}"
    zh_glosses: list[dict[str, Any]] = []
    meanings: list[dict[str, Any]] = []
    etym_raw_parts: list[str] = []
    morph_parts: list[dict[str, str]] = []
    morph_explanation = ""
    derived_terms: list[dict[str, str]] = []
    related_terms: list[dict[str, str]] = []
    synonyms: list[dict[str, str]] = []

    current_pos = ""
    current_subsec = ""
    current_trans_sense = ""
    seen_zh: set[str] = set()
    seen_family: set[str] = set()
    seen_syn: set[str] = set()

    for line in en_sec.splitlines():
        s = line.strip()
        if not s:
            continue

        hm = re.match(r"^(={3,5})\s*(.+?)\s*\1$", s)
        if hm:
            level = len(hm.group(1))
            title = hm.group(2).strip()
            tlow = title.lower()
            if tlow.startswith("etymology"):
                current_pos = ""
                current_subsec = "etymology"
            elif tlow in ("noun", "verb", "adjective", "adverb", "preposition", "conjunction", "pronoun", "interjection", "determiner", "phrase", "idiom", "proper noun"):
                current_pos = tlow
                current_subsec = "pos"
            elif tlow.startswith("derived terms"):
                current_subsec = "derived"
            elif tlow.startswith("related terms"):
                current_subsec = "related"
            elif tlow.startswith("synonyms"):
                current_subsec = "synonyms"
            elif tlow.startswith("translations"):
                current_subsec = "translations"
            else:
                if level <= 3:
                    current_pos = ""
                current_subsec = tlow
            continue

        if current_subsec == "etymology":
            # Parse affix/prefix/suffix/compound templates for morphology
            am = re.search(r"\{\{(affix|af|prefix|pre|suffix|suf|confix|compound|com)\|en\|([^}]+)\}\}", s)
            if am and not morph_parts:
                kind = am.group(1)
                raw_pieces = [p.strip() for p in am.group(2).split("|") if p.strip() and not re.match(r"^(nocat|lang|t\d+|tr\d+|alt\d+|id\d+|gloss\d+)=", p)]
                # Extract optional glosses t1, t2...
                gloss_map: dict[int, str] = {}
                for gm in re.finditer(r"\bt(\d+)=([^|}]+)", am.group(2)):
                    gloss_map[int(gm.group(1))] = gm.group(2).strip()
                for idx, piece in enumerate(raw_pieces, start=1):
                    role = "part"
                    if piece.endswith("-"):
                        role = "prefix"
                    elif piece.startswith("-"):
                        role = "suffix"
                    elif kind in ("prefix", "pre") and idx == 1:
                        role = "prefix"
                    elif kind in ("suffix", "suf") and idx == len(raw_pieces):
                        role = "suffix"
                    else:
                        role = "root/base"
                    morph_parts.append({"part": piece, "role": role, "meaning": gloss_map.get(idx, "")})
                morph_explanation = f"由 {' + '.join(p['part'] for p in morph_parts)} 构成（来源：Wiktionary 模板）。"

            cleaned = _strip_wikitext_inline(s)
            if cleaned and len(etym_raw_parts) < 3:
                etym_raw_parts.append(cleaned)

        elif current_subsec == "pos" and s.startswith("# ") and not s.startswith("#:"):
            def_text = _strip_wikitext_inline(s[2:])
            if def_text and len(def_text) > 2:
                pos_bucket = next((m for m in meanings if m["partOfSpeech"] == current_pos), None)
                if not pos_bucket:
                    pos_bucket = {"partOfSpeech": current_pos or "other", "definitions": []}
                    meanings.append(pos_bucket)
                if len(pos_bucket["definitions"]) < 4:
                    pos_bucket["definitions"].append({"definition": def_text, "example": ""})

        elif current_subsec == "pos" and "{{synonyms|en|" in s:
            sm = re.search(r"\{\{synonyms\|en\|([^}]+)\}\}", s)
            if sm:
                for raw_syn in sm.group(1).split("|"):
                    cand = raw_syn.strip()
                    if not cand or "=" in cand or cand.startswith("Thesaurus:") or cand.lower() in seen_syn or cand.lower() == term.lower():
                        continue
                    seen_syn.add(cand.lower())
                    if len(synonyms) < 10:
                        synonyms.append({"term": cand, "pos": current_pos, "gloss_zh": "", "relation": "synonym"})

        elif current_subsec == "translations":
            tm = re.search(r"\{\{trans-top\|([^|}]+)", s)
            if tm:
                current_trans_sense = tm.group(1).strip()
                continue
            if "{{trans-bottom" in s:
                current_trans_sense = ""
                continue
            if "Mandarin:" in s or re.search(r"\{\{t\+?\s*\|\s*(?:cmn|zh)\|", s):
                # Extract Chinese translation terms {{t+|cmn|...|tr=...}}
                zh_terms: list[str] = []
                for zm in re.finditer(r"\{\{t\+?\s*\|\s*(?:cmn|zh)\s*\|\s*([^|}]+)(?:\|([^}]+))?\}\}", s):
                    word_zh = _to_simplified(zm.group(1).strip())
                    if word_zh and _has_chinese(word_zh) and word_zh not in zh_terms:
                        zh_terms.append(word_zh)
                if zh_terms:
                    key = f"{current_pos}:{','.join(zh_terms[:4])}"
                    if key not in seen_zh and len(zh_glosses) < 8:
                        seen_zh.add(key)
                        zh_glosses.append(
                            {
                                "pos": current_pos or "",
                                "gloss": "、".join(zh_terms[:4]),
                                "sense_en": current_trans_sense,
                                "source": "Wiktionary (CC BY-SA)",
                            }
                        )

        elif current_subsec in ("derived", "related") and (s.startswith("*") or "{{col" in s or "{{der" in s):
            cands: list[str] = [lm.group(1).strip() for lm in re.finditer(r"\{\{l\|en\|([^|}]+)", s)]
            # Also parse {{col|en|w1|w2|...}} / {{col2|en|...}} / {{col3|en|...}} / {{der3|en|...}}
            for cm in re.finditer(r"\{\{(?:col\d*|der\d*)\|en\|([^}]+)\}\}", s):
                for part in cm.group(1).split("|"):
                    p = part.strip()
                    if p and "=" not in p and not p.startswith("title:"):
                        cands.append(p)
            for cand in cands:
                low = cand.lower()
                if not cand or low == term.lower() or low in seen_family or len(cand) > 36:
                    continue
                seen_family.add(low)
                item = {
                    "term": cand,
                    "pos": "",
                    "gloss_zh": "",
                    "relation": "derivative" if current_subsec == "derived" else "related",
                }
                if current_subsec == "derived" and len(derived_terms) < 12:
                    derived_terms.append(item)
                elif current_subsec == "related" and len(related_terms) < 12:
                    related_terms.append(item)

        elif current_subsec == "synonyms" and s.startswith("*"):
            for lm in re.finditer(r"\{\{(?:l|syn)\|en\|([^|}]+)", s):
                cand = lm.group(1).strip()
                low = cand.lower()
                if cand and low != term.lower() and low not in seen_syn and len(synonyms) < 10:
                    seen_syn.add(low)
                    synonyms.append({"term": cand, "pos": current_pos, "gloss_zh": "", "relation": "synonym"})

    result: dict[str, Any] = {
        "zh_glosses": zh_glosses,
        "meanings": meanings,
        "source_url": source_url,
    }

    # Extract multi-line {{col|en|...}} / {{der2|en|...}} blocks inside Derived/Related sections
    if "word_family" in modules:
        for sec_name, target_list in (("Derived terms", derived_terms), ("Related terms", related_terms)):
            sec_m = re.search(rf"^={{3,5}}\s*{sec_name}\s*={{3,5}}\s*$", en_sec, re.MULTILINE | re.IGNORECASE)
            if not sec_m:
                continue
            rest = en_sec[sec_m.end() :]
            nxt = re.search(r"^={2,5}\s*[^=]", rest, re.MULTILINE)
            block = rest[: nxt.start()] if nxt else rest
            for cm in re.finditer(r"\{\{(?:col\d*|der\d*|rel\d*)\|en\|([^}]+)\}\}", block, re.DOTALL):
                for part in cm.group(1).split("|"):
                    cand = part.strip()
                    if not cand or "=" in cand or cand.startswith("title:") or "\n" in cand:
                        continue
                    low = cand.lower()
                    if low == term.lower() or low in seen_family or len(cand) > 36:
                        continue
                    seen_family.add(low)
                    if len(target_list) < 12:
                        target_list.append(
                            {
                                "term": cand,
                                "pos": "",
                                "gloss_zh": "",
                                "relation": "derivative" if sec_name == "Derived terms" else "related",
                            }
                        )

    if "morphology" in modules:
        # Conservative English prefix check backed by Wiktionary etymology/definition (never fabricated)
        if not morph_parts and term.lower().startswith("im") and len(term) > 6 and meanings:
            first_defs = " ".join(
                d.get("definition", "").lower() for m in meanings for d in m.get("definitions", [])[:2]
            )
            stem = term.lower()[2:]
            if f"not {stem}" in first_defs:
                morph_parts = [
                    {"part": "im-", "role": "prefix", "meaning": "否定：不、无"},
                    {"part": stem, "role": "root/base", "meaning": f"词基（可继续查 {stem}）"},
                ]
                morph_explanation = f"由否定前缀 im- + {stem} 构成（依据 Wiktionary 释义“not {stem}”核对）。"
        if morph_parts:
            result["morphology"] = {
                "status": "ok",
                "parts": morph_parts,
                "explanation": morph_explanation,
                "is_coinage": False,
                "source": "Wiktionary (CC BY-SA)",
                "source_url": source_url,
            }
        else:
            result["morphology"] = {
                "status": "empty",
                "parts": [],
                "explanation": "",
                "is_coinage": False,
                "source": "Wiktionary",
                "source_url": source_url,
            }

    if "etymology" in modules:
        if etym_raw_parts:
            summary = " ".join(etym_raw_parts)
            # Detect origin language hint conservatively
            origin_lang = ""
            for pat, zh_name in [
                ("拉丁语", "拉丁语"), ("Latin", "拉丁语"),
                ("古法语", "古法语"), ("Old French", "古法语"),
                ("中古法语", "中古法语"), ("Middle French", "中古法语"),
                ("法语", "法语"), ("French", "法语"),
                ("古希腊语", "古希腊语"), ("Ancient Greek", "古希腊语"),
                ("希腊语", "希腊语"), ("Greek", "希腊语"),
                ("古英语", "古英语"), ("Old English", "古英语"),
                ("中古英语", "中古英语"), ("Middle English", "中古英语"),
                ("中古荷兰语", "中古荷兰语"), ("Middle Dutch", "中古荷兰语"),
                ("德语", "德语"), ("German", "德语"),
                ("古诺尔斯语", "古诺尔斯语"), ("Old Norse", "古诺尔斯语"),
            ]:
                if pat in summary:
                    origin_lang = zh_name
                    break
            result["etymology"] = {
                "status": "ok",
                "origin_lang": origin_lang,
                "summary": summary[:600],
                "source": "Wiktionary (CC BY-SA)",
                "source_url": source_url,
                "etymonline_url": f"https://www.etymonline.com/search?q={quote(term)}",
            }
        else:
            result["etymology"] = {
                "status": "empty",
                "origin_lang": "",
                "summary": "",
                "source": "Wiktionary",
                "source_url": source_url,
                "etymonline_url": f"https://www.etymonline.com/search?q={quote(term)}",
            }

    if "word_family" in modules:
        combined = [*derived_terms, *related_terms]
        result["word_family"] = {
            "status": "ok" if (combined or synonyms) else "empty",
            "derivatives": derived_terms,
            "related": related_terms,
            "synonyms": synonyms,
            "source": "Wiktionary (CC BY-SA)",
            "source_url": source_url,
        }

    return result


def _detect_transparent_coinage(term: str) -> dict[str, Any] | None:
    """
    Detect transparent authorial coinages like `unDursleyish` (prefix + capitalized ProperName + suffix)
    without fabricating ancient etymology.
    """
    clean = clean_term(term)
    if " " in clean or len(clean) < 6:
        return None
    m = re.match(r"^(un|non|re|anti|sub|pre|post|over|under|pro|mis)?([A-Z][a-z]{2,})(ish|esque|ism|ist|ize|ise|like|less|ness|ly|ed|ing|ian|ic|y)$", clean)
    if not m:
        return None
    pre, stem, suf = m.group(1) or "", m.group(2), m.group(3)
    prefix_meanings = {"un": "否定：不、非", "non": "非", "re": "再", "anti": "反", "sub": "次/亚", "pre": "前", "post": "后", "over": "过度", "under": "不足", "pro": "亲", "mis": "误"}
    suffix_meanings = {"ish": "像……一样的；带有……风格的", "esque": "……风格的", "ism": "主义/风格", "ist": "……派/者", "like": "像……的", "less": "无……的", "ness": "……特质", "ian": "……式的/人"}
    parts: list[dict[str, str]] = []
    if pre:
        parts.append({"part": f"{pre}-", "role": "prefix", "meaning": prefix_meanings.get(pre, "")})
    parts.append({"part": stem, "role": "root/base", "meaning": "专有名词词基（作者造词）"})
    if suf:
        parts.append({"part": f"-{suf}", "role": "suffix", "meaning": suffix_meanings.get(suf, "派生后缀")})
    return {
        "status": "ok",
        "parts": parts,
        "explanation": f"临时派生/作者造词：{' + '.join(p['part'] for p in parts)}。现代构词拆解，非古代词源。",
        "is_coinage": True,
        "source": "透明构词分析",
        "source_url": "",
    }


def _classify_http_error(exc: Exception) -> str:
    if isinstance(exc, httpx.TimeoutException):
        return "timeout"
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code == 429:
            return "quota_exceeded"
        if code in (401, 403):
            return "unconfigured"
        return "error"
    if isinstance(exc, (httpx.ConnectError, httpx.NetworkError)):
        return "offline"
    return "error"


async def _fetch_wiktionary(term: str, modules: set[str]) -> tuple[dict[str, Any], str]:
    url = f"https://en.wiktionary.org/w/api.php?action=parse&page={quote(term.replace(' ', '_'))}&prop=wikitext&format=json&formatversion=2"
    try:
        async with httpx.AsyncClient(timeout=6.0, headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            payload = resp.json()
        if "error" in payload or not payload.get("parse", {}).get("wikitext"):
            return {}, "no_result"
        parsed = _parse_wiktionary_page(term, payload["parse"]["wikitext"], modules)
        if not parsed:
            return {}, "no_result"
        return parsed, "ok"
    except Exception as exc:
        return {}, _classify_http_error(exc)


async def _fetch_zh_wiktionary(term: str) -> tuple[list[dict[str, Any]], str]:
    url = f"https://zh.wiktionary.org/w/api.php?action=parse&page={quote(term.replace(' ', '_'))}&prop=wikitext&format=json&formatversion=2"
    try:
        async with httpx.AsyncClient(timeout=6.0, headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            payload = resp.json()
        if "error" in payload or not payload.get("parse", {}).get("wikitext"):
            return [], "no_result"
        glosses = _parse_zh_wiktionary_page(term, payload["parse"]["wikitext"])
        return (glosses, "ok") if glosses else ([], "no_result")
    except Exception as exc:
        return [], _classify_http_error(exc)


def _clean_mymemory_candidate(text: str) -> str:
    s = _to_simplified(str(text or "").strip())
    if not s or not _has_chinese(s):
        return ""
    if "\n" in s or "\r" in s or len(s) > 28:
        return ""
    if any(bad in s for bad in ("{0}", "{1}", "%s", "%d", "<", ">", "MYMEMORY WARNING")):
        return ""
    return s.strip(" 。；;，,")


def _normalize_match_text(text: str) -> str:
    s = (text or "").replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    s = clean_term(s)
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def normalize_word_family(raw: Any) -> dict[str, Any] | None:
    """Normalize word_family from either dict object or legacy/generator list format."""
    if raw is None:
        return None
    if isinstance(raw, list):
        derivatives: list[dict[str, str]] = []
        related: list[dict[str, str]] = []
        synonyms: list[dict[str, str]] = []
        for item in raw:
            if isinstance(item, str):
                term = item.strip()
                if term:
                    related.append({"term": term, "pos": "", "gloss_zh": "", "relation": "related"})
                continue
            if not isinstance(item, dict):
                continue
            term = str(item.get("term") or item.get("word") or "").strip()
            if not term:
                continue
            entry = {
                "term": term,
                "pos": str(item.get("pos") or ""),
                "gloss_zh": str(item.get("gloss_zh") or item.get("gloss") or ""),
                "relation": str(item.get("relation") or ""),
            }
            rel = entry["relation"].lower()
            if any(k in rel for k in ("deriv", "派生")):
                derivatives.append(entry)
            elif any(k in rel for k in ("syn", "近义", "同义")):
                synonyms.append(entry)
            else:
                related.append(entry)
        has_any = bool(derivatives or related or synonyms)
        return {
            "status": "ok" if has_any else "empty",
            "derivatives": derivatives,
            "related": related,
            "synonyms": synonyms,
            "source": "本书批注" if has_any else "",
            "source_url": "",
        }
    if isinstance(raw, dict):
        derivatives = raw.get("derivatives") if isinstance(raw.get("derivatives"), list) else []
        related = raw.get("related") if isinstance(raw.get("related"), list) else []
        synonyms = raw.get("synonyms") if isinstance(raw.get("synonyms"), list) else []
        has_any = bool(derivatives or related or synonyms)
        out = dict(raw)
        out["derivatives"] = derivatives
        out["related"] = related
        out["synonyms"] = synonyms
        out["status"] = out.get("status") or ("ok" if has_any else "empty")
        return out
    return None


def normalize_morphology(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    parts = raw.get("parts") if isinstance(raw.get("parts"), list) else []
    expl = str(raw.get("explanation") or "")
    out = dict(raw)
    out["parts"] = parts
    out["explanation"] = expl
    out["status"] = out.get("status") or ("ok" if (parts or expl) else "empty")
    return out


def normalize_etymology(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    summary = str(raw.get("summary") or raw.get("evolution") or "")
    out = dict(raw)
    out["summary"] = summary
    out["status"] = out.get("status") or ("ok" if summary else "empty")
    return out


async def _fetch_mymemory(term: str) -> tuple[list[dict[str, Any]], str]:
    url = f"https://api.mymemory.translated.net/get?q={quote(term)}&langpair=en|zh-CN"
    try:
        async with httpx.AsyncClient(timeout=4.5, headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            payload = resp.json()
        if int(payload.get("responseStatus") or 0) != 200:
            return [], "no_result"
        glosses: list[dict[str, Any]] = []
        seen: set[str] = set()
        resp_data = payload.get("responseData") or {}
        primary_match = resp_data.get("match")
        primary_ok = True
        if primary_match is not None:
            try:
                primary_ok = float(primary_match) >= 0.7
            except (TypeError, ValueError):
                primary_ok = False
        primary = _clean_mymemory_candidate(resp_data.get("translatedText", "")) if primary_ok else ""
        if primary:
            seen.add(primary)
            glosses.append(
                {
                    "pos": "",
                    "gloss": primary,
                    "sense_en": "",
                    "source": "MyMemory 机器翻译（兜底）",
                    "is_machine_translation": True,
                }
            )
        for m in payload.get("matches") or []:
            if len(glosses) >= 2:
                break
            score = float(m.get("match") or 0)
            if score < 0.85:
                continue
            cand = _clean_mymemory_candidate(m.get("translation", ""))
            if cand and cand not in seen:
                seen.add(cand)
                glosses.append(
                    {
                        "pos": "",
                        "gloss": cand,
                        "sense_en": "",
                        "source": "MyMemory 机器翻译（兜底）",
                        "is_machine_translation": True,
                    }
                )
        return (glosses, "ok") if glosses else ([], "no_result")
    except Exception as exc:
        return [], _classify_http_error(exc)


async def _fetch_free_dictionary(term: str) -> tuple[dict[str, Any], str]:
    if " " in term:
        return {}, "no_result"
    url = f"https://api.dictionaryapi.dev/api/v2/entries/en/{quote(term.lower())}"
    try:
        async with httpx.AsyncClient(timeout=5.0, headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(url)
            if resp.status_code == 404:
                return {}, "no_result"
            resp.raise_for_status()
            payload = resp.json()
        if not isinstance(payload, list) or not payload:
            return {}, "no_result"
        entry = payload[0]
        phonetic = entry.get("phonetic") or ""
        audio_url = ""
        for ph in entry.get("phonetics", []):
            if not phonetic and ph.get("text"):
                phonetic = ph["text"]
            if not audio_url and ph.get("audio"):
                audio_url = ph["audio"]
        meanings: list[dict[str, Any]] = []
        for m in entry.get("meanings", [])[:4]:
            defs = [
                {"definition": d.get("definition", ""), "example": d.get("example", "")}
                for d in m.get("definitions", [])[:3]
                if d.get("definition")
            ]
            if defs:
                meanings.append({"partOfSpeech": m.get("partOfSpeech", ""), "definitions": defs})
        return {"phonetic": phonetic, "audio_url": audio_url, "meanings": meanings}, "ok"
    except Exception as exc:
        return {}, _classify_http_error(exc)


async def _fetch_oxford(term: str, app_id: str, app_key: str) -> tuple[dict[str, Any], str]:
    if not app_id or not app_key:
        return {}, "unconfigured"
    headers = {"app_id": app_id, "app_key": app_key}
    # Official Oxford Dictionaries API EN->ZH translations endpoint
    url = f"https://od-api-sandbox.oxforddictionaries.com/api/v2/translations/en/zh/{quote(term.lower())}"
    try:
        async with httpx.AsyncClient(timeout=6.0, headers=headers) as client:
            resp = await client.get(url)
            if resp.status_code == 404:
                return {}, "no_result"
            resp.raise_for_status()
            payload = resp.json()
        zh_glosses: list[dict[str, Any]] = []
        meanings: list[dict[str, Any]] = []
        phonetic = ""
        audio_url = ""
        for res in payload.get("results", []):
            for lex in res.get("lexicalEntries", []):
                pos = ((lex.get("lexicalCategory") or {}).get("id") or "").lower()
                for pr in lex.get("pronunciations") or []:
                    if not phonetic and pr.get("phoneticSpelling"):
                        phonetic = f"/{pr['phoneticSpelling']}/"
                    if not audio_url and pr.get("audioFile"):
                        audio_url = pr["audioFile"]
                for ent in lex.get("entries", []):
                    for sense in ent.get("senses", []):
                        trans = [t.get("text", "").strip() for t in (sense.get("translations") or []) if t.get("text")]
                        if trans:
                            zh_glosses.append(
                                {
                                    "pos": pos,
                                    "gloss": "、".join(trans[:4]),
                                    "sense_en": "",
                                    "source": "Oxford Dictionaries API",
                                }
                            )
        return {"phonetic": phonetic, "audio_url": audio_url, "zh_glosses": zh_glosses, "meanings": meanings}, (
            "ok" if zh_glosses else "no_result"
        )
    except Exception as exc:
        return {}, _classify_http_error(exc)


async def _fetch_custom(term: str, base_url: str, api_key: str) -> tuple[dict[str, Any], str]:
    if not base_url:
        return {}, "unconfigured"
    headers = {"Accept": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    url = f"{base_url.rstrip('/')}?term={quote(term)}"
    try:
        async with httpx.AsyncClient(timeout=6.0, headers=headers) as client:
            resp = await client.get(url)
            if resp.status_code == 404:
                return {}, "no_result"
            resp.raise_for_status()
            data = resp.json()
        if not isinstance(data, dict):
            return {}, "error"
        zh = data.get("zh_glosses") or []
        return {
            "phonetic": str(data.get("phonetic") or ""),
            "audio_url": str(data.get("audio_url") or ""),
            "zh_glosses": zh if isinstance(zh, list) else [],
            "meanings": data.get("meanings") if isinstance(data.get("meanings"), list) else [],
        }, "ok" if (zh or data.get("meanings")) else "no_result"
    except Exception as exc:
        return {}, _classify_http_error(exc)


def _generate_ai_context_explanation(term: str, context_sentence: str) -> tuple[dict[str, Any] | None, str]:
    if settings.dict_ai_fallback_enabled != "true":
        return None, "disabled"
    provider = (settings.llm_provider or "mock").lower()
    if provider == "mock":
        return None, "unconfigured"
    prompt = (
        f"请用简洁中文解释英文表达「{term}」在下面句子的语境含义，返回严格 JSON：\n"
        f'{{"gloss_zh":"不超过12字中文","pos":"","explanation_zh":"1-2句语境说明"}}\n'
        f"句子：{context_sentence[:360]}"
    )
    try:
        text_out = ""
        if provider == "gemini" and settings.gemini_api_key:
            from google import genai

            client = genai.Client(api_key=settings.gemini_api_key)
            inter = client.interactions.create(model=settings.gemini_model, input=prompt)
            text_out = (inter.output_text or "").strip()
        elif provider == "openai" and (settings.openai_api_key or "localhost" in settings.openai_base_url):
            headers = {"Content-Type": "application/json"}
            if settings.openai_api_key:
                headers["Authorization"] = f"Bearer {settings.openai_api_key}"
            resp = httpx.post(
                f"{settings.openai_base_url.rstrip('/')}/chat/completions",
                headers=headers,
                json={"model": settings.openai_model, "messages": [{"role": "user", "content": prompt}], "max_tokens": 220},
                timeout=12.0,
            )
            resp.raise_for_status()
            text_out = resp.json()["choices"][0]["message"]["content"].strip()
        elif provider == "anthropic" and settings.anthropic_api_key:
            resp = httpx.post(
                "https://api.anthropic.com/v1/messages",
                headers={"x-api-key": settings.anthropic_api_key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"},
                json={"model": settings.anthropic_model, "max_tokens": 220, "messages": [{"role": "user", "content": prompt}]},
                timeout=12.0,
            )
            resp.raise_for_status()
            text_out = resp.json()["content"][0]["text"].strip()
        else:
            return None, "unconfigured"

        m = re.search(r"\{.*\}", text_out, re.DOTALL)
        parsed = json.loads(m.group(0) if m else text_out)
        if not parsed.get("gloss_zh"):
            return None, "error"
        return {
            "gloss_zh": str(parsed["gloss_zh"]),
            "pos": str(parsed.get("pos") or ""),
            "explanation_zh": str(parsed.get("explanation_zh") or ""),
            "source": "AI 解释",
            "is_ai": True,
        }, "ok"
    except Exception as exc:
        return None, _classify_http_error(exc)


def _context_overlap_score(
    ann: Annotation,
    *,
    prefix: str | None = None,
    suffix: str | None = None,
    context_sentence: str | None = None,
) -> int:
    score = 0
    norm_pre = _normalize_match_text(prefix or "")
    norm_suf = _normalize_match_text(suffix or "")
    norm_ctx = _normalize_match_text(context_sentence or "")
    ann_pre = _normalize_match_text(ann.prefix or "")
    ann_suf = _normalize_match_text(ann.suffix or "")
    ann_ctx = _normalize_match_text(ann.context_sentence or "")

    if norm_pre and ann_pre:
        if ann_pre.endswith(norm_pre) or norm_pre.endswith(ann_pre):
            score += 40
        elif norm_pre[-12:] in ann_pre or ann_pre[-12:] in norm_pre:
            score += 20
    if norm_suf and ann_suf:
        if ann_suf.startswith(norm_suf) or norm_suf.startswith(ann_suf):
            score += 40
        elif norm_suf[:12] in ann_suf or ann_suf[:12] in norm_suf:
            score += 20
    if norm_ctx and ann_ctx:
        if norm_ctx == ann_ctx:
            score += 30
        elif norm_ctx in ann_ctx or ann_ctx in norm_ctx:
            score += 15
    return score


def find_context_match_in_db(
    db: Session,
    *,
    term: str,
    book_id: UUID | None = None,
    chapter_index: int | None = None,
    paragraph_id: str | None = None,
    annotation_id: UUID | None = None,
    prefix: str | None = None,
    suffix: str | None = None,
    context_sentence: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """
    Match selected term against current book/chapter/paragraph annotations first.
    Supports exact match disambiguation via prefix/suffix/context and multi-word
    sub-phrase matching (e.g. "hold with" -> "didn't hold with").
    Returns (sentence_match, enclosing_phrase).
    """
    sentence_match: dict[str, Any] | None = None
    enclosing_phrase: dict[str, Any] | None = None
    norm_low = _normalize_match_text(term)

    if annotation_id is not None:
        ann = db.get(Annotation, annotation_id)
        if ann and ann.state != "deleted":
            sentence_match = {
                "annotation_id": str(ann.id),
                "exact": ann.exact,
                "category_key": ann.category_key,
                "short_gloss": ann.short_gloss,
                "note": ann.note,
                "has_chinese": _has_chinese(ann.short_gloss),
                "source": "个人修改" if ann.state == "edited" or ann.origin == "user" else "本书批注",
                "state": ann.state,
                "extra_data": ann.extra_data or {},
            }
            return sentence_match, None

    if book_id is None or not norm_low:
        return None, None

    stmt = select(Annotation).where(
        Annotation.book_id == book_id,
        Annotation.state != "deleted",
    )
    if chapter_index is not None:
        stmt = stmt.where(Annotation.chapter_index == chapter_index)
    if paragraph_id:
        stmt = stmt.where(Annotation.paragraph_id == paragraph_id)
    rows = list(db.scalars(stmt).all())

    # Prefer context-matched, then user-edited / user-origin exact match
    exact_hits = [r for r in rows if _normalize_match_text(r.exact) == norm_low]
    if exact_hits:
        exact_hits.sort(
            key=lambda a: (
                -_context_overlap_score(a, prefix=prefix, suffix=suffix, context_sentence=context_sentence),
                0 if (a.origin == "user" or a.state == "edited") else 1,
                0 if _has_chinese(a.short_gloss) else 1,
                0 if a.category_key in VOCAB_CATS else 1,
            )
        )
        best = exact_hits[0]
        sentence_match = {
            "annotation_id": str(best.id),
            "exact": best.exact,
            "category_key": best.category_key,
            "short_gloss": best.short_gloss,
            "note": best.note,
            "has_chinese": _has_chinese(best.short_gloss),
            "source": "个人修改" if best.state == "edited" or best.origin == "user" else "本书批注",
            "state": best.state,
            "extra_data": best.extra_data or {},
        }

    # Check if user selected a single word OR sub-phrase inside an annotated phrase/idiom
    # (e.g., "hold" or "hold with" in "didn't hold with")
    term_len = len(norm_low)
    pattern = re.compile(rf"(?<!\w){re.escape(norm_low)}(?!\w)", re.IGNORECASE)
    phrase_hits = [
        r
        for r in rows
        if r.category_key in ("idiom", "nuance", "vocab")
        and len(_normalize_match_text(r.exact)) > term_len
        and pattern.search(_normalize_match_text(r.exact))
    ]
    if phrase_hits:
        phrase_hits.sort(
            key=lambda r: (
                -_context_overlap_score(r, prefix=prefix, suffix=suffix, context_sentence=context_sentence),
                0 if r.category_key == "idiom" else (1 if r.category_key == "nuance" else 2),
                0 if _has_chinese(r.short_gloss) else 1,
                len(_normalize_match_text(r.exact)),
            )
        )
        ph = phrase_hits[0]
        enclosing_phrase = {
            "annotation_id": str(ph.id),
            "exact": ph.exact,
            "category_key": ph.category_key,
            "short_gloss": ph.short_gloss,
            "note": ph.note,
            "has_chinese": _has_chinese(ph.short_gloss),
        }

    return sentence_match, enclosing_phrase


async def _lookup_word_online_impl(
    term: str,
    modules: list[str],
    *,
    provider_override: str | None = None,
    oxford_app_id_override: str | None = None,
    oxford_app_key_override: str | None = None,
    custom_url_override: str | None = None,
    custom_key_override: str | None = None,
) -> dict[str, Any]:
    clean = clean_term(term)
    mod_set = set(modules or ["zh", "en"])
    provider = (provider_override or settings.dict_provider or "auto").lower()
    ox_id = oxford_app_id_override if oxford_app_id_override is not None else settings.oxford_app_id
    ox_key = oxford_app_key_override if oxford_app_key_override is not None else settings.oxford_app_key
    cust_url = custom_url_override if custom_url_override is not None else settings.dict_custom_api_url
    cust_key = custom_key_override if custom_key_override is not None else settings.dict_custom_api_key

    ext_links = build_external_links(clean)
    provider_status: dict[str, str] = {}
    phonetic = ""
    audio_url = ""
    zh_glosses: list[dict[str, Any]] = []
    meanings: list[dict[str, Any]] = []
    sources: list[str] = []
    lemma = clean.lower()
    inflection_note = ""
    morphology: dict[str, Any] | None = None
    etymology: dict[str, Any] | None = None
    word_family: dict[str, Any] | None = None

    # Detect transparent coinage immediately for morphology (e.g. unDursleyish)
    coinage = _detect_transparent_coinage(clean) if "morphology" in mod_set else None

    # Oxford / Custom first when configured or selected
    if provider == "oxford" or (provider == "auto" and ox_id and ox_key):
        ox_res, ox_st = await _fetch_oxford(clean, ox_id, ox_key)
        provider_status["oxford"] = ox_st
        if ox_st == "ok":
            zh_glosses.extend(ox_res.get("zh_glosses") or [])
            meanings.extend(ox_res.get("meanings") or [])
            phonetic = phonetic or ox_res.get("phonetic") or ""
            audio_url = audio_url or ox_res.get("audio_url") or ""
            sources.append("Oxford Dictionaries API")
    elif provider == "custom" or (provider == "auto" and cust_url):
        cu_res, cu_st = await _fetch_custom(clean, cust_url, cust_key)
        provider_status["custom"] = cu_st
        if cu_st == "ok":
            zh_glosses.extend(cu_res.get("zh_glosses") or [])
            meanings.extend(cu_res.get("meanings") or [])
            phonetic = phonetic or cu_res.get("phonetic") or ""
            audio_url = audio_url or cu_res.get("audio_url") or ""
            sources.append("Custom Dictionary API")

    need_wiki = (
        provider in ("auto", "wiktionary")
        and (
            ("zh" in mod_set and not zh_glosses)
            or "morphology" in mod_set
            or "etymology" in mod_set
            or "word_family" in mod_set
        )
    )
    need_free = ("en" in mod_set or not phonetic or not audio_url) and " " not in clean

    # Query Free Dictionary API and Wiktionary concurrently
    tasks: list[asyncio.Future[Any] | Any] = []
    task_names: list[str] = []
    if need_wiki:
        tasks.append(_fetch_wiktionary(clean.lower(), mod_set))
        task_names.append("wiktionary")
    if need_free:
        tasks.append(_fetch_free_dictionary(clean.lower()))
        task_names.append("dictionaryapi")

    if tasks:
        results = await asyncio.gather(*tasks)
        for name, (res, st) in zip(task_names, results):
            provider_status[name] = st
            if st == "ok":
                if name == "wiktionary":
                    if not zh_glosses and res.get("zh_glosses"):
                        zh_glosses.extend(res["zh_glosses"])
                    if not meanings and res.get("meanings"):
                        meanings.extend(res["meanings"])
                    if "morphology" in res:
                        morphology = res["morphology"]
                    if "etymology" in res:
                        etymology = res["etymology"]
                    if "word_family" in res:
                        word_family = res["word_family"]
                    sources.append("Wiktionary")
                elif name == "dictionaryapi":
                    phonetic = phonetic or res.get("phonetic") or ""
                    audio_url = audio_url or res.get("audio_url") or ""
                    if res.get("meanings"):
                        # Prefer Free Dictionary API English defs for learner readability
                        meanings = res["meanings"]
                    sources.append("Free Dictionary API")

    # Free keyless supplement 1: check zh.wiktionary for the EXACT word BEFORE lemmatizing
    # (so e.g. adjective "arresting" gets "吸引人的" instead of falling back to verb "arrest" = "逮捕")
    if "zh" in mod_set and provider in ("auto", "wiktionary") and len(zh_glosses) < 2:
        zhw_res, zhw_st = await _fetch_zh_wiktionary(clean.lower())
        provider_status["zh_wiktionary"] = zhw_st
        if zhw_st == "ok" and zhw_res:
            _merge_zh_glosses(zh_glosses, zhw_res)
            if "中文维基词典" not in sources:
                sources.append("中文维基词典")

    # Lemmatization fallback (e.g. drills -> drill)
    if (not zh_glosses or not meanings) and " " not in clean and provider != "free_only":
        for cand in _candidate_lemmas(clean):
            w_res, w_st = await _fetch_wiktionary(cand, mod_set)
            if w_st == "ok" and (w_res.get("zh_glosses") or w_res.get("meanings") or w_res.get("etymology", {}).get("status") == "ok"):
                lemma = cand
                inflection_note = f"词形还原：{clean} → {cand}（屈折变化，不等同于词根拆解）"
                if not zh_glosses and w_res.get("zh_glosses"):
                    _merge_zh_glosses(zh_glosses, w_res["zh_glosses"])
                if not meanings and w_res.get("meanings"):
                    meanings.extend(w_res["meanings"])
                if morphology is None or morphology.get("status") != "ok":
                    if w_res.get("morphology", {}).get("status") == "ok":
                        morphology = w_res["morphology"]
                if etymology is None or etymology.get("status") != "ok":
                    if w_res.get("etymology", {}).get("status") == "ok":
                        etymology = w_res["etymology"]
                if word_family is None or word_family.get("status") != "ok":
                    if w_res.get("word_family", {}).get("status") == "ok":
                        word_family = w_res["word_family"]
                if "Wiktionary" not in sources:
                    sources.append("Wiktionary")
                provider_status["wiktionary_lemma"] = "ok"
                break

    # If still zero Chinese after exact zh.wiktionary and en.wiktionary lemma, check zh.wiktionary lemma
    if "zh" in mod_set and provider in ("auto", "wiktionary") and not zh_glosses and lemma and lemma != clean.lower():
        zhw_res2, zhw_st2 = await _fetch_zh_wiktionary(lemma)
        provider_status["zh_wiktionary_lemma"] = zhw_st2
        if zhw_st2 == "ok" and zhw_res2:
            _merge_zh_glosses(zh_glosses, zhw_res2)
            if "中文维基词典" not in sources:
                sources.append("中文维基词典")

    # Free keyless supplement 2 (last-resort fallback ONLY when both Wiktionary sources have zero Chinese).
    # For multi-word phrasal verbs/idioms that already have English definitions (e.g. "hold with"),
    # skip MyMemory literal MT so it never contradicts the English sense with e.g. "持有".
    is_multiword_with_en = (" " in clean) and bool(meanings)
    if "zh" in mod_set and provider in ("auto", "wiktionary") and not zh_glosses and not is_multiword_with_en:
        mm_res, mm_st = await _fetch_mymemory(clean)
        provider_status["mymemory"] = mm_st
        if mm_st == "ok" and mm_res:
            _merge_zh_glosses(zh_glosses, mm_res)
            if "MyMemory" not in sources:
                sources.append("MyMemory")

    # Apply transparent coinage fallback if Wiktionary had no morphology breakdown
    if "morphology" in mod_set and coinage and (not morphology or morphology.get("status") != "ok"):
        morphology = coinage

    # Ensure requested optional modules always have explicit status
    if "morphology" in mod_set and morphology is None:
        morphology = {"status": "empty", "parts": [], "explanation": "", "is_coinage": False, "source": "", "source_url": ext_links.get("wiktionary", "")}
    if "etymology" in mod_set and etymology is None:
        etymology = {"status": "empty", "origin_lang": "", "summary": "", "source": "", "source_url": ext_links.get("wiktionary", ""), "etymonline_url": ext_links.get("etymonline", "")}
    if "word_family" in mod_set and word_family is None:
        word_family = {"status": "empty", "derivatives": [], "related": [], "synonyms": [], "source": "", "source_url": ext_links.get("wiktionary", "")}

    error_message = ""
    if not zh_glosses and "zh" in mod_set:
        if any(v == "offline" for v in provider_status.values()):
            error_message = "当前无法连接在线词典服务，联网后可重新查词。"
        elif any(v == "timeout" for v in provider_status.values()):
            error_message = "在线词典响应超时，可重试或使用下方词典外查。"
        elif any(v == "quota_exceeded" for v in provider_status.values()):
            error_message = "在线词典配额已用尽，可切换来源或使用下方词典外查。"
        elif provider == "oxford" and provider_status.get("oxford") == "unconfigured":
            error_message = "尚未配置有效的 Oxford Dictionaries API 授权，请前往设置配置或使用外查。"
        else:
            error_message = "暂未查到中文释义，可查看英文补充、词典外查或手动填写。"

    return {
        "word": clean,
        "lemma": lemma,
        "phonetic": phonetic,
        "audio_url": audio_url,
        "meanings": meanings,
        "zh_glosses": zh_glosses,
        "mw_url": ext_links.get("merriam_webster", f"https://www.merriam-webster.com/dictionary/{quote(clean)}"),
        "external_links": ext_links,
        "source": " · ".join(sources) if sources else "fallback",
        "inflection_note": inflection_note,
        "morphology": morphology,
        "etymology": etymology,
        "word_family": word_family,
        "provider_status": provider_status,
        "error_message": error_message,
    }


async def lookup_word_online(
    term: str,
    modules: list[str] | None = None,
    *,
    provider_override: str | None = None,
    oxford_app_id_override: str | None = None,
    oxford_app_key_override: str | None = None,
    custom_url_override: str | None = None,
    custom_key_override: str | None = None,
) -> dict[str, Any]:
    """Coalesce identical in-flight requests and use short-TTL memory cache (NO disk persistence)."""
    clean = clean_term(term)
    if not clean or is_long_sentence(clean):
        return {
            "word": term.strip(),
            "lemma": "",
            "phonetic": "",
            "audio_url": "",
            "meanings": [],
            "zh_glosses": [],
            "mw_url": "",
            "external_links": {},
            "source": "skipped",
            "skipped": True,
            "reason": "sentence_too_long",
            "inflection_note": "",
            "provider_status": {},
            "error_message": "选段较长，不发起整句词典查询。",
        }

    mod_list = sorted(set(modules or ["zh", "en"]) - {"ai_context"})
    cache_key = f"{provider_override or settings.dict_provider}:{clean.lower()}:{','.join(mod_list)}"
    # Skip memory cache when caller passes test credential overrides
    use_mem = oxford_app_key_override is None and custom_key_override is None and provider_override is None

    if use_mem:
        cached = _mem_get(cache_key)
        if cached is not None:
            return dict(cached)
        inflight = _IN_FLIGHT.get(cache_key)
        if inflight is not None:
            return dict(await inflight)

    async def _run() -> dict[str, Any]:
        return await _lookup_word_online_impl(
            clean,
            mod_list,
            provider_override=provider_override,
            oxford_app_id_override=oxford_app_id_override,
            oxford_app_key_override=oxford_app_key_override,
            custom_url_override=custom_url_override,
            custom_key_override=custom_key_override,
        )

    if not use_mem:
        return await _run()

    task = asyncio.create_task(_run())
    _IN_FLIGHT[cache_key] = task
    try:
        res = await task
        if res.get("zh_glosses") or res.get("meanings"):
            _mem_set(cache_key, res)
        return dict(res)
    finally:
        _IN_FLIGHT.pop(cache_key, None)


def clear_memory_dict_cache() -> None:
    _MEM_TTL_CACHE.clear()
