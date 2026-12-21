from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


MarkScope = Literal["book", "global"]
ThemeId = Literal["warm-paper", "forest-mist", "ocean-calm", "midnight-ocean"]
ReadingMode = Literal["plain", "immersive", "intensive"]
ReadingDensity = Literal["minimal", "moderate", "rich"]
LinkMode = Literal["always-faint", "focus-only"]
GenerationMode = Literal["novel", "article"]
LegendStyle = Literal[
    "highlight",
    "underline",
    "dashed-underline",
    "double-underline",
    "dotted-underline",
    "squiggly",
    "box",
]


class BookOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    author: str
    source_type: str
    generation_mode: str
    content_fingerprint: str
    pack_version: int = 1
    reading_progress: dict[str, Any]
    preferences: dict[str, Any]
    status: str
    created_at: datetime
    annotation_count: int = 0
    link_count: int = 0
    starred_count: int = 0
    vocab_count: int = 0
    mastered_count: int = 0
    due_review_count: int = 0


class BookPatch(BaseModel):
    title: str | None = None
    author: str | None = None
    generation_mode: GenerationMode | None = None
    reading_progress: dict[str, Any] | None = None
    preferences: dict[str, Any] | None = None


class FromUrlRequest(BaseModel):
    url: str
    title: str | None = None
    generation_mode: GenerationMode = "article"
    auto_generate: bool = True
    llm_provider: str | None = None


class FromTextRequest(BaseModel):
    title: str
    text: str
    author: str = ""
    generation_mode: GenerationMode = "article"
    auto_generate: bool = True
    llm_provider: str | None = None
    study_pack: dict[str, Any] | None = None


class GenerateRequest(BaseModel):
    generation_mode: GenerationMode | None = None
    llm_provider: str | None = None


class LegendCategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID | None
    category_key: str
    label: str
    description: str
    color: str
    style: str
    show_in_immersive: bool
    show_in_intensive: bool
    visible: bool
    sort_order: int


class LegendCategoryPatch(BaseModel):
    label: str | None = None
    description: str | None = None
    color: str | None = None
    style: LegendStyle | None = None
    show_in_immersive: bool | None = None
    show_in_intensive: bool | None = None
    visible: bool | None = None


class AnnotationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID
    category_key: str
    style: str | None
    chapter_index: int
    paragraph_id: str
    exact: str
    prefix: str
    suffix: str
    cfi: str | None
    short_gloss: str
    note: str
    sentence_zh: str
    context_sentence: str = ""
    tags: list[str] = Field(default_factory=list)
    extra_data: dict[str, Any] = Field(default_factory=dict)
    mastery_level: int = 0
    ease_factor: float = 2.5
    interval_days: int = 0
    review_count: int = 0
    next_review_at: datetime | None = None
    sync_scope: MarkScope = "global"
    in_personal_review: bool = False
    has_preset: bool = False
    starred: bool
    origin: str
    state: str
    updated_at: datetime


class AnnotationCreate(BaseModel):
    category_key: str = "vocab"
    style: str | None = None
    chapter_index: int = 0
    paragraph_id: str = ""
    exact: str
    prefix: str = ""
    suffix: str = ""
    cfi: str | None = None
    short_gloss: str = ""
    note: str = ""
    sentence_zh: str = ""
    context_sentence: str = ""
    tags: list[str] = Field(default_factory=list)
    extra_data: dict[str, Any] = Field(default_factory=dict)
    sync_scope: MarkScope = "global"
    in_personal_review: bool | None = None
    starred: bool = False


class AnnotationPatch(BaseModel):
    category_key: str | None = None
    style: str | None = None
    short_gloss: str | None = None
    note: str | None = None
    sentence_zh: str | None = None
    context_sentence: str | None = None
    tags: list[str] | None = None
    extra_data: dict[str, Any] | None = None
    mastery_level: int | None = None
    sync_scope: MarkScope | None = None
    in_personal_review: bool | None = None
    starred: bool | None = None
    cfi: str | None = None
    is_auto_enrichment: bool = False
    merge_extra_data: bool = True
    expected_updated_at: datetime | None = None


class RestorePresetRequest(BaseModel):
    fields: list[str] = Field(default_factory=list)
    use_latest: bool = False


class BatchCfiItem(BaseModel):
    id: UUID
    cfi: str


class BatchLinkCfiItem(BaseModel):
    id: UUID
    from_cfi: str | None = None
    to_cfi: str | None = None


class LinkOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID
    link_type: str
    label: str
    color: str
    line_style: str
    from_chapter: int
    from_pid: str
    from_exact: str
    from_prefix: str
    from_suffix: str
    from_cfi: str | None
    to_chapter: int
    to_pid: str
    to_exact: str
    to_prefix: str
    to_suffix: str
    to_cfi: str | None
    note: str
    origin: str
    state: str
    updated_at: datetime


class LinkCreate(BaseModel):
    link_type: str = "coreference"
    label: str = ""
    color: str = "#5C7C99"
    line_style: Literal["solid", "dashed"] = "solid"
    from_chapter: int = 0
    from_pid: str = ""
    from_exact: str
    from_prefix: str = ""
    from_suffix: str = ""
    from_cfi: str | None = None
    to_chapter: int = 0
    to_pid: str = ""
    to_exact: str
    to_prefix: str = ""
    to_suffix: str = ""
    to_cfi: str | None = None
    note: str = ""


class LinkPatch(BaseModel):
    link_type: str | None = None
    label: str | None = None
    color: str | None = None
    line_style: Literal["solid", "dashed"] | None = None
    note: str | None = None
    from_cfi: str | None = None
    to_cfi: str | None = None


class EntityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID
    name: str
    entity_type: str
    summary: str
    first_paragraph_id: str


class ParagraphNoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID
    chapter_index: int
    paragraph_id: str
    summary_zh: str
    note: str
    tags: list[str] = Field(default_factory=list)
    origin: str
    state: str
    updated_at: datetime


class ParagraphNoteCreate(BaseModel):
    chapter_index: int = 0
    paragraph_id: str
    summary_zh: str = ""
    note: str = ""
    tags: list[str] = Field(default_factory=list)


class ParagraphNotePatch(BaseModel):
    summary_zh: str | None = None
    note: str | None = None
    tags: list[str] | None = None


class BookNoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    book_id: UUID
    scope: str
    chapter_index: int | None
    title: str
    content: str
    note_type: str
    origin: str = "user"
    state: str = "active"
    updated_at: datetime


class BookNoteCreate(BaseModel):
    scope: Literal["chapter", "book"] = "chapter"
    chapter_index: int | None = None
    title: str = ""
    content: str = ""
    note_type: Literal["summary", "retelling", "reflection"] = "summary"


class BookNotePatch(BaseModel):
    title: str | None = None
    content: str | None = None
    note_type: Literal["summary", "retelling", "reflection"] | None = None
    chapter_index: int | None = None


class StudyPackOut(BaseModel):
    book: BookOut
    legend_categories: list[LegendCategoryOut]
    annotations: list[AnnotationOut]
    links: list[LinkOut]
    entities: list[EntityOut]
    paragraph_notes: list[ParagraphNoteOut] = Field(default_factory=list)
    book_notes: list[BookNoteOut] = Field(default_factory=list)


class ReaderMetaOut(BaseModel):
    book: BookOut
    legend_categories: list[LegendCategoryOut]
    content_fingerprint: str
    pack_version: int
    chapter_count: int
    chapter_annotation_counts: dict[str, int] = Field(default_factory=dict)
    entities_count: int = 0
    appreciation_count: int = 0
    book_notes_count: int = 0
    spine_to_chapter: dict[str, int] = Field(default_factory=dict)
    chapter_to_spine: dict[str, int] = Field(default_factory=dict)


class ChapterStudyPackOut(BaseModel):
    book_id: UUID
    chapter_index: int
    content_fingerprint: str
    pack_version: int
    annotations: list[AnnotationOut]
    links: list[LinkOut]
    paragraph_notes: list[ParagraphNoteOut] = Field(default_factory=list)
    book_notes: list[BookNoteOut] = Field(default_factory=list)


class ReadingMarkOut(BaseModel):
    personal: bool
    id: UUID
    exact: str
    level: int
    category_key: str
    style: str | None
    forms: list[str] = Field(default_factory=list)


class VocabHighlightsOut(BaseModel):
    marks: list[ReadingMarkOut] = Field(default_factory=list)
    version: str
    terms: dict[str, int] = Field(default_factory=dict)
    mastered_terms: list[str] = Field(default_factory=list)


class AdoptLegacySrsRequest(BaseModel):
    annotation_ids: list[UUID] = Field(default_factory=list)
    adopt_all_untracked: bool = False


class MergeStatsOut(BaseModel):
    inserted_annotations: int = 0
    updated_annotations: int = 0
    preserved_annotations: int = 0
    inserted_links: int = 0
    updated_links: int = 0
    preserved_links: int = 0
    inserted_entities: int = 0
    inserted_paragraph_notes: int = 0
    preserved_paragraph_notes: int = 0
    inserted_book_notes: int = 0
    verification: dict[str, Any] = Field(default_factory=dict)


class AnnImportPayload(BaseModel):
    format: str = "english-annotated-reading.ann.v2"
    export_kind: str | None = None
    book_meta: dict[str, Any] = Field(default_factory=dict)
    legend_categories: list[dict[str, Any]] = Field(default_factory=list)
    annotations: list[dict[str, Any]] = Field(default_factory=list)
    links: list[dict[str, Any]] = Field(default_factory=list)
    entities: list[dict[str, Any]] = Field(default_factory=list)
    paragraph_notes: list[dict[str, Any]] = Field(default_factory=list)
    book_notes: list[dict[str, Any]] = Field(default_factory=list)
    deleted_annotations: list[dict[str, Any]] = Field(default_factory=list)
    deleted_links: list[dict[str, Any]] = Field(default_factory=list)
    deleted_paragraph_notes: list[dict[str, Any]] = Field(default_factory=list)
    deleted_book_notes: list[dict[str, Any]] = Field(default_factory=list)


class VocabItemOut(AnnotationOut):
    book_title: str = ""


class SrsReviewRequest(BaseModel):
    rating: Literal[1, 2, 3, 4]


class SrsSummaryOut(BaseModel):
    due_count: int
    total_vocab: int
    mastered_count: int
    learning_count: int
    new_count: int


class DictionaryLookupRequest(BaseModel):
    term: str
    target_lang: str = "zh"
    modules: list[str] = Field(default_factory=lambda: ["zh", "en"])
    book_id: UUID | None = None
    chapter_index: int | None = None
    paragraph_id: str | None = None
    annotation_id: UUID | None = None
    context_sentence: str | None = None
    prefix: str | None = None
    suffix: str | None = None


class DictionaryOut(BaseModel):
    word: str
    lemma: str = ""
    phonetic: str = ""
    audio_url: str = ""
    meanings: list[dict[str, Any]] = Field(default_factory=list)
    mw_url: str
    source: str = "dictionaryapi"
    skipped: bool = False
    reason: str = ""
    zh_glosses: list[dict[str, Any]] = Field(default_factory=list)
    sentence_match: dict[str, Any] | None = None
    enclosing_phrase: dict[str, Any] | None = None
    inflection_note: str = ""
    ai_explanation: dict[str, Any] | None = None
    morphology: dict[str, Any] | None = None
    etymology: dict[str, Any] | None = None
    word_family: dict[str, Any] | None = None
    external_links: dict[str, str] = Field(default_factory=dict)
    provider_status: dict[str, str] = Field(default_factory=dict)
    error_message: str = ""


class SearchHitOut(BaseModel):
    annotation_id: UUID
    book_id: UUID
    book_title: str
    category_key: str
    chapter_index: int
    paragraph_id: str
    exact: str
    short_gloss: str
    note: str
    starred: bool


class TTSSynthesizeRequest(BaseModel):
    text: str
    engine: str | None = None  # edge | gemini | openai | mock
    voice: str | None = None
    style: str = "natural, clear American English narration"


class TTSSynthesizeResponse(BaseModel):
    cache_key: str
    engine: str
    voice: str
    audio_url: str
    mime_type: str
    duration_ms: int
    word_timings: list[dict[str, Any]]
    cached: bool
