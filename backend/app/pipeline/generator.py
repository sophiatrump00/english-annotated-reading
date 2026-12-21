from __future__ import annotations

import json
import re
from abc import ABC, abstractmethod
from typing import Any

import httpx

from app.config import settings
from app.pipeline.anchor_verifier import verify_annotations_and_links
from app.pipeline.models import ParsedChapter

STUDY_PACK_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "annotations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "category_key": {"type": "string"},
                    "style": {"type": "string"},
                    "paragraph_id": {"type": "string"},
                    "exact": {"type": "string"},
                    "prefix": {"type": "string"},
                    "suffix": {"type": "string"},
                    "short_gloss": {"type": "string"},
                    "note": {"type": "string"},
                    "sentence_zh": {"type": "string"},
                    "extra_data": {
                        "type": "object",
                        "properties": {
                            "phonetic": {"type": "string"},
                            "pos": {"type": "string"},
                            "lemma": {"type": "string"},
                            "en_def": {"type": "string"},
                            "morphology": {"type": "object"},
                            "etymology": {"type": "object"},
                            "word_family": {
                                "type": "object",
                                "properties": {
                                    "derivatives": {"type": "array"},
                                    "related": {"type": "array"},
                                    "synonyms": {"type": "array"},
                                },
                            },
                            "collocations": {"type": "array"},
                            "synonyms": {"type": "array"},
                            "appreciation": {"type": "object"},
                        },
                    },
                },
                "required": ["category_key", "paragraph_id", "exact", "short_gloss", "note"],
            },
        },
        "links": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "link_type": {"type": "string"},
                    "label": {"type": "string"},
                    "line_style": {"type": "string"},
                    "from_pid": {"type": "string"},
                    "from_exact": {"type": "string"},
                    "to_pid": {"type": "string"},
                    "to_exact": {"type": "string"},
                    "note": {"type": "string"},
                },
                "required": ["link_type", "label", "from_pid", "from_exact", "to_pid", "to_exact"],
            },
        },
        "entities": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "entity_type": {"type": "string"},
                    "summary": {"type": "string"},
                    "first_paragraph_id": {"type": "string"},
                },
                "required": ["name", "entity_type", "summary"],
            },
        },
    },
    "required": ["annotations", "links", "entities"],
}


def build_chapter_prompt(
    chapter: ParsedChapter,
    generation_mode: str,
    prior_entities: list[dict[str, Any]],
) -> tuple[str, str]:
    if generation_mode == "novel":
        system_prompt = (
            "You are an expert literary ESL reading coach. Produce restrained, high-value annotations "
            "for non-native English readers that preserve reading flow. Focus on: vivid verbs/idioms (`vocab`, `idiom`), "
            "contextual word nuances (`nuance`), figurative imagery (`rhetoric`), foreshadowing (`key_point`), "
            "pronoun/motif links (`coreference`, `foreshadow`), and character/location X-Ray cards (`entities`). "
            "Every `exact`, `from_exact`, and `to_exact` MUST be an exact verbatim substring of the paragraph text."
        )
    else:
        system_prompt = (
            "You are an expert analytical English essay & periodical reading coach (Economist/Atlantic style). "
            "Dissect complex syntax (`syntax`), rhetorical metaphors (`rhetoric`), precise collocations (`idiom`), "
            "contextual vocabulary (`vocab`, `nuance`), core thesis points (`key_point`), and inverted/elliptical structures (`clause_box`). "
            "Include long-distance subject-verb and discourse logic links (`syntax_sv`, `discourse`, `coreference`), "
            "plus natural Chinese reference sentence translations (`sentence_zh`). "
            "Every `exact`, `from_exact`, and `to_exact` MUST be an exact verbatim substring of the paragraph text."
        )

    para_lines = "\n".join(f"[{p.pid}] {p.text}" for p in chapter.paragraphs)
    prior_summary = (
        json.dumps(prior_entities[-15:], ensure_ascii=False) if prior_entities else "[]"
    )
    user_prompt = (
        f"Chapter {chapter.index}: {chapter.title}\n"
        f"Prior entities for naming consistency: {prior_summary}\n\n"
        f"Paragraphs:\n{para_lines}\n\n"
        "Return strict JSON matching keys: annotations, links, entities. "
        "Allowed category_key values: vocab, idiom, syntax, nuance, rhetoric, key_point, clause_box. "
        "Optional annotation extra_data fields (only include when verifiable, never fabricate): "
        "phonetic, pos, lemma, en_def, morphology ({parts, explanation, is_coinage, source}), "
        "etymology ({origin_lang, summary, evolution, source}), "
        "word_family ({derivatives: [{term, pos, gloss_zh}], related: [{term, pos, gloss_zh}], synonyms: [{term, gloss_zh}]}), collocations ([{phrase, gloss_zh}]), synonyms ([{term, nuance_zh}])."
    )
    return system_prompt, user_prompt


class BaseLLMProvider(ABC):
    @abstractmethod
    def generate_chapter_pack(
        self,
        chapter: ParsedChapter,
        generation_mode: str,
        prior_entities: list[dict[str, Any]],
    ) -> dict[str, Any]:
        raise NotImplementedError


# Curated bilingual glosses + linguistic detectors for zero-key Mock mode
MOCK_LEXICON: dict[str, tuple[str, str, str]] = {
    "gnawed endlessly": ("rhetoric", "拟人动词：不断啃噬", "gnaw 原指啮齿动物啃咬，用来写海浪日复一日侵蚀崖壁，极具画面感。"),
    "had no business tending": ("idiom", "惯用表达：根本不该/轮不到去照管", "have no business doing sth. 表示“无权或不够格做某事”，带有明显轻视语气。"),
    "salt-bitten horizon": ("nuance", "意象搭配：海风侵蚀的天际线", "salt-bitten 形容长期受海盐与海风吹打的粗粝质感。"),
    "coveted": ("vocab", "v. 垂涎，觊觎", "比 want 语气更强，常暗示对他人利益或租约的贪婪企图。"),
    "skip a beat": ("key_point", "伏笔细节：漏跳一拍", "前文对机械发条隐患的轻描淡写，为后文危机埋下伏笔。"),
    "hesitated for half a heartbeat": ("key_point", "呼应危机：停顿了半拍", "机械卡顿与前文 skip a beat 首尾呼应。"),
    "seize their pretext": ("idiom", "搭配：抓住借口发难", "pretext 指为了达到真实目的而寻找的表面借口。"),
    "inexplicably forgiving": ("nuance", "熟词僻义：出奇地温和宜人", "forgiving 此处不指宽容他人，而形容室内气候对人体友善舒适。"),
    "vernacular dwellings": ("vocab", "建筑术语：本土传统民居", "vernacular 在建筑学中指顺应当地气候与材料的民间传统营造。"),
    "banking": ("nuance", "熟词僻义：积蓄、存储（热量）", "除“银行”外，作动词可表示像储蓄一样把能量或热量存积下来。"),
    "a collective thermal tax": ("rhetoric", "隐喻：集体热税", "把空调排向街面的废热类比为转嫁给行人与邻居的隐性税负。"),
    "hermetically sealed": ("clause_box", "高阶搭配：气密封闭的", "形容现代玻璃幕墙建筑完全隔绝自然气流的状态。"),
    "thermal inertia": ("vocab", "物理概念：热惰性/蓄热缓冲", "厚重墙体延缓昼夜温差传导的能力。"),
}

STOPWORDS = {
    "their", "there", "which", "would", "could", "should", "about", "after", "before",
    "while", "where", "other", "these", "those", "through", "between", "under", "during",
    "without", "against", "across", "being", "every", "never", "still", "because", "though",
}


class MockLLMProvider(BaseLLMProvider):
    """Deterministic zero-API-key generator producing verified annotations, links, and entities."""

    def generate_chapter_pack(
        self,
        chapter: ParsedChapter,
        generation_mode: str,
        prior_entities: list[dict[str, Any]],
    ) -> dict[str, Any]:
        annotations: list[dict[str, Any]] = []
        links: list[dict[str, Any]] = []
        entities: list[dict[str, Any]] = []
        seen_exact: set[str] = set()
        seen_entities: set[str] = {e["name"] for e in prior_entities}

        for p in chapter.paragraphs:
            text = p.text
            sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
            first_sentence = sentences[0] if sentences else text

            # 1. Match curated phrases when present verbatim
            for phrase, (cat, gloss, note) in MOCK_LEXICON.items():
                idx = text.find(phrase)
                if idx != -1 and phrase not in seen_exact:
                    seen_exact.add(phrase)
                    sent = next((s for s in sentences if phrase in s), first_sentence)
                    annotations.append(
                        {
                            "category_key": cat,
                            "chapter_index": chapter.index,
                            "paragraph_id": p.pid,
                            "exact": phrase,
                            "prefix": text[max(0, idx - 20) : idx],
                            "suffix": text[idx + len(phrase) : idx + len(phrase) + 20],
                            "short_gloss": gloss,
                            "note": note,
                            "sentence_zh": f"【参考译文】{sent}（语境核心：{gloss}）",
                            "context_sentence": sent,
                        }
                    )

            # 2. Detect long/complex multi-clause sentence for syntax analysis
            for sent in sentences:
                words = sent.split()
                if len(words) >= 22 and (", which " in sent or ", " in sent) and sent[:45] not in seen_exact:
                    # Select a clean clause or full sentence without trailing period ambiguity
                    target_slice = sent.rstrip(".")
                    if target_slice in text and len(annotations) < 12:
                        seen_exact.add(target_slice[:45])
                        annotations.append(
                            {
                                "category_key": "syntax",
                                "chapter_index": chapter.index,
                                "paragraph_id": p.pid,
                                "exact": target_slice,
                                "short_gloss": "长难句拆解：注意主句主干与从句/状语修饰层次",
                                "note": f"该句共 {len(words)} 词，建议先剥离逗号插入语或定语从句，抓准核心主谓宾逻辑。",
                                "sentence_zh": f"【整句参考译文】{sent}",
                                "context_sentence": sent,
                            }
                        )
                    break

            # 3. Ensure every paragraph has at least 1 rich lexical highlight if none matched yet
            if not any(a["paragraph_id"] == p.pid for a in annotations):
                long_words = re.findall(r"\b[a-z]{8,}\b", text)
                picked = next((w for w in long_words if w not in STOPWORDS and w not in seen_exact), None)
                if picked:
                    seen_exact.add(picked)
                    sent = next((s for s in sentences if picked in s), first_sentence)
                    annotations.append(
                        {
                            "category_key": "vocab",
                            "chapter_index": chapter.index,
                            "paragraph_id": p.pid,
                            "exact": picked,
                            "short_gloss": f"高阶词汇 {picked}：结合本段语境把握词义",
                            "note": f"词条 `{picked}` 在该段承担关键语义推进，可点击发音并结合前后搭配记忆。",
                            "sentence_zh": f"【参考译文】{sent}",
                            "context_sentence": sent,
                        }
                    )

            # 4. Extract capitalized multi-word names as entities (especially in novel mode)
            for m in re.finditer(r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b", text):
                name = m.group(1)
                if name not in seen_entities and not name.startswith(("Chapter ", "Part ", "On ", "By ", "When ")):
                    seen_entities.add(name)
                    entities.append(
                        {
                            "name": name,
                            "entity_type": "Character" if generation_mode == "novel" else "Entity",
                            "summary": f"首次出现于 {p.pid}：{first_sentence[:110]}...",
                            "first_paragraph_id": p.pid,
                        }
                    )

        # 5. Build meaningful within-chapter links (coreference / discourse)
        for i in range(len(chapter.paragraphs) - 1):
            p_prev = chapter.paragraphs[i]
            p_next = chapter.paragraphs[i + 1]
            # Look for pronoun at start of next paragraph referencing a noun phrase or name in previous
            m_pron = re.match(r"^(They|He|She|It)\b", p_next.text)
            if m_pron:
                pron = m_pron.group(1)
                # Pick a noun phrase or entity in p_prev
                m_noun = re.search(r"\b([A-Z][a-z]+\s+[A-Z][a-z]+|the\s+[a-z]+\s+[a-z]+)\b", p_prev.text)
                if m_noun:
                    links.append(
                        {
                            "link_type": "coreference",
                            "label": f"跨段指代：{pron} → {m_noun.group(1)}",
                            "line_style": "solid",
                            "from_chapter": chapter.index,
                            "from_pid": p_prev.pid,
                            "from_exact": m_noun.group(1),
                            "to_chapter": chapter.index,
                            "to_pid": p_next.pid,
                            "to_exact": pron,
                            "note": f"段首代词 `{pron}` 回指前段提到的 `{m_noun.group(1)}`。",
                        }
                    )

        # Same-paragraph subject-verb link when ", which ... ," occurs
        for p in chapter.paragraphs:
            m_sv = re.search(r"(The\s+[a-z]+(?:\s+of\s+[^,]+)?),\s+which\s+[^,]+,\s+([a-z]+\s+[a-z]+)", p.text)
            if m_sv:
                links.append(
                    {
                        "link_type": "syntax_sv",
                        "label": f"长距主谓：{m_sv.group(1)[:24]} → {m_sv.group(2)}",
                        "line_style": "dashed",
                        "from_chapter": chapter.index,
                        "from_pid": p.pid,
                        "from_exact": m_sv.group(1),
                        "to_chapter": chapter.index,
                        "to_pid": p.pid,
                        "to_exact": m_sv.group(2),
                        "note": "跨越非限制性定语从句连接主语与核心谓语。",
                    }
                )

        return {"annotations": annotations, "links": links, "entities": entities}


class GeminiLLMProvider(BaseLLMProvider):
    """Uses official google-genai Interactions API (current SDK standard)."""

    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model

    def generate_chapter_pack(
        self,
        chapter: ParsedChapter,
        generation_mode: str,
        prior_entities: list[dict[str, Any]],
    ) -> dict[str, Any]:
        from google import genai

        system_prompt, user_prompt = build_chapter_prompt(chapter, generation_mode, prior_entities)
        client = genai.Client(api_key=self.api_key)
        interaction = client.interactions.create(
            model=self.model,
            system_instruction=system_prompt,
            input=user_prompt,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": STUDY_PACK_JSON_SCHEMA,
            },
        )
        raw_text = interaction.output_text or "{}"
        return json.loads(raw_text)


class OpenAICompatibleLLMProvider(BaseLLMProvider):
    def __init__(self, api_key: str, base_url: str, model: str) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model

    def generate_chapter_pack(
        self,
        chapter: ParsedChapter,
        generation_mode: str,
        prior_entities: list[dict[str, Any]],
    ) -> dict[str, Any]:
        system_prompt, user_prompt = build_chapter_prompt(chapter, generation_mode, prior_entities)
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.2,
        }
        resp = httpx.post(f"{self.base_url}/chat/completions", headers=headers, json=payload, timeout=90.0)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]
        return json.loads(content)


class AnthropicLLMProvider(BaseLLMProvider):
    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model

    def generate_chapter_pack(
        self,
        chapter: ParsedChapter,
        generation_mode: str,
        prior_entities: list[dict[str, Any]],
    ) -> dict[str, Any]:
        system_prompt, user_prompt = build_chapter_prompt(chapter, generation_mode, prior_entities)
        headers = {
            "x-api-key": self.api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "max_tokens": 4096,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt + "\nOutput valid JSON only."}],
        }
        resp = httpx.post("https://api.anthropic.com/v1/messages", headers=headers, json=payload, timeout=90.0)
        resp.raise_for_status()
        text = resp.json()["content"][0]["text"]
        m = re.search(r"\{[\s\S]*\}", text)
        return json.loads(m.group(0) if m else text)


def get_llm_provider(provider_override: str | None = None) -> BaseLLMProvider:
    name = (provider_override or settings.llm_provider or "mock").lower()
    if name == "gemini" and settings.gemini_api_key:
        return GeminiLLMProvider(settings.gemini_api_key, settings.gemini_model)
    if name == "openai" and (settings.openai_api_key or "localhost" in settings.openai_base_url or "127.0.0.1" in settings.openai_base_url):
        return OpenAICompatibleLLMProvider(settings.openai_api_key, settings.openai_base_url, settings.openai_model)
    if name == "anthropic" and settings.anthropic_api_key:
        return AnthropicLLMProvider(settings.anthropic_api_key, settings.anthropic_model)
    return MockLLMProvider()


def generate_study_pack_for_chapters(
    chapters: list[ParsedChapter],
    generation_mode: str,
    provider_override: str | None = None,
) -> dict[str, Any]:
    provider = get_llm_provider(provider_override)
    raw_annotations: list[dict[str, Any]] = []
    raw_links: list[dict[str, Any]] = []
    collected_entities: list[dict[str, Any]] = []
    seen_entity_names: set[str] = set()

    for ch in chapters:
        chunk = provider.generate_chapter_pack(ch, generation_mode, collected_entities)
        for ann in chunk.get("annotations", []):
            ann.setdefault("chapter_index", ch.index)
            raw_annotations.append(ann)
        for lnk in chunk.get("links", []):
            lnk.setdefault("from_chapter", ch.index)
            lnk.setdefault("to_chapter", ch.index)
            raw_links.append(lnk)
        for ent in chunk.get("entities", []):
            name = (ent.get("name") or "").strip()
            if name and name not in seen_entity_names:
                seen_entity_names.add(name)
                collected_entities.append(ent)

    # Cross-chapter foreshadowing link in Mock mode when chapter 2 echoes chapter 1
    if isinstance(provider, MockLLMProvider) and len(chapters) >= 2:
        ch0_text = " ".join(p.text for p in chapters[0].paragraphs)
        ch1_text = " ".join(p.text for p in chapters[1].paragraphs)
        if "skip a beat" in ch0_text and "hesitated for half a heartbeat" in ch1_text:
            p0 = next(p.pid for p in chapters[0].paragraphs if "skip a beat" in p.text)
            p1 = next(p.pid for p in chapters[1].paragraphs if "hesitated for half a heartbeat" in p.text)
            raw_links.append(
                {
                    "link_type": "foreshadow",
                    "label": "跨章伏笔：skip a beat → hesitated for half a heartbeat",
                    "line_style": "dashed",
                    "from_chapter": 0,
                    "from_pid": p0,
                    "from_exact": "skip a beat",
                    "to_chapter": 1,
                    "to_pid": p1,
                    "to_exact": "hesitated for half a heartbeat",
                    "note": "第一章结尾埋下的发条隐患，在第二章正面爆发。",
                }
            )
        elif "passive thermal batteries" in ch0_text and "thermal inertia" in ch1_text:
            p0 = next(p.pid for p in chapters[0].paragraphs if "passive thermal batteries" in p.text)
            p1 = next(p.pid for p in chapters[1].paragraphs if "thermal inertia" in p.text)
            raw_links.append(
                {
                    "link_type": "discourse",
                    "label": "跨节呼应：passive thermal batteries ↔ thermal inertia",
                    "line_style": "dashed",
                    "from_chapter": 0,
                    "from_pid": p0,
                    "from_exact": "passive thermal batteries",
                    "to_chapter": 1,
                    "to_pid": p1,
                    "to_exact": "thermal inertia",
                    "note": "结语重新呼应开篇提出的“被动热电池”核心概念。",
                }
            )

    verified = verify_annotations_and_links(chapters, raw_annotations, raw_links)
    return {
        "annotations": verified.annotations,
        "links": verified.links,
        "entities": collected_entities,
        "verification": verified.summary(),
    }
