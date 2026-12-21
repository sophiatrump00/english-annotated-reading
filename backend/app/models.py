import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship

from app.database import Base

JSONB_COMPAT = JSON().with_variant(JSONB(), "postgresql")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


DEFAULT_PREFERENCES: dict[str, Any] = {
    "theme": "warm-paper",
    "mode": "intensive",
    "density": "moderate",
    "hideMastered": True,
    "reduceRepeats": True,
    "preferIdiom": True,
    "preferNuance": True,
    "keepPersonalMarks": True,
    "showCrossBookVocabInLight": False,
    "bilingualEnabled": False,
    "vocabHighlightEnabled": True,
    "linkMode": "always-faint",
    "wordSpeed": 0.9,
    "articleSpeed": 1.0,
    "fontSize": 18,
    "flow": "paginated",
}


def default_preferences_for_mode(generation_mode: str) -> dict[str, Any]:
    """Return book default preferences aligned with genre: novel -> light (immersive), article -> intensive."""
    prefs = dict(DEFAULT_PREFERENCES)
    prefs["mode"] = "immersive" if generation_mode == "novel" else "intensive"
    return prefs

DEFAULT_LEGEND_CATEGORIES: list[dict[str, Any]] = [
    {
        "category_key": "vocab",
        "label": "重点词汇",
        "description": "核心生词、高阶表达与精准动词",
        "color": "#5C7C99",
        "style": "underline",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 1,
    },
    {
        "category_key": "idiom",
        "label": "地道搭配 / 习语",
        "description": "固定搭配、动词短语与习惯用语",
        "color": "#5E8068",
        "style": "dashed-underline",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 2,
    },
    {
        "category_key": "syntax",
        "label": "长难句主干",
        "description": "复杂从句切分、远距离主谓与句法骨架",
        "color": "#B5843F",
        "style": "double-underline",
        "show_in_immersive": False,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 3,
    },
    {
        "category_key": "nuance",
        "label": "熟词僻义 / 语境微义",
        "description": "语境特殊义项、微妙语气或隐含反讽",
        "color": "#A96873",
        "style": "dotted-underline",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 4,
    },
    {
        "category_key": "rhetoric",
        "label": "佳句赏析 / 修辞笔法",
        "description": "文笔妙处、平替对比、画面感、反讽与写作手法",
        "color": "#7C6D91",
        "style": "squiggly",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 5,
    },
    {
        "category_key": "key_point",
        "label": "核心论点 / 伏笔",
        "description": "文章论点转折或小说关键情节伏笔",
        "color": "#B5843F",
        "style": "highlight",
        "show_in_immersive": False,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 6,
    },
    {
        "category_key": "clause_box",
        "label": "特殊结构 / 倒装省略",
        "description": "倒装、虚拟、强调句或独立主格",
        "color": "#5C7C99",
        "style": "box",
        "show_in_immersive": False,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 7,
    },
    {
        "category_key": "question",
        "label": "存疑 / 待查",
        "description": "临时标记未理解透彻处（可自选线型）",
        "color": "#A96873",
        "style": "dotted-underline",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 8,
    },
    {
        "category_key": "free_mark",
        "label": "自由标记",
        "description": "个人定制重点或临时摘录（可自选线型）",
        "color": "#5E8068",
        "style": "highlight",
        "show_in_immersive": True,
        "show_in_intensive": True,
        "visible": True,
        "sort_order": 9,
    },
]


class Book(Base):
    __tablename__ = "books"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    author: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)  # txt|md|pdf|epub|url
    generation_mode: Mapped[str] = mapped_column(String(32), default="article", nullable=False)  # novel|article
    epub_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    content_fingerprint: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    pack_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    reading_progress: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT, default=dict, nullable=False)
    preferences: Mapped[dict[str, Any]] = mapped_column(
        JSONB_COMPAT,
        default=lambda: dict(DEFAULT_PREFERENCES),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(32), default="ready", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    annotations: Mapped[list["Annotation"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    links: Mapped[list["Link"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    entities: Mapped[list["Entity"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    paragraph_notes: Mapped[list["ParagraphNote"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    book_notes: Mapped[list["BookNote"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )
    legend_categories: Mapped[list["LegendCategory"]] = relationship(
        back_populates="book", cascade="all, delete-orphan"
    )


class LegendCategory(Base):
    __tablename__ = "legend_categories"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=True,
    )
    category_key: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(32), default="#5C7C99", nullable=False)
    style: Mapped[str] = mapped_column(String(32), default="underline", nullable=False)
    show_in_immersive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    show_in_intensive: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    book: Mapped[Book | None] = relationship(back_populates="legend_categories")

    __table_args__ = (
        Index("ix_legend_book_key", "book_id", "category_key"),
    )


class Annotation(Base):
    __tablename__ = "annotations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=False,
    )
    category_key: Mapped[str] = mapped_column(String(64), default="vocab", nullable=False)
    style: Mapped[str | None] = mapped_column(String(32), nullable=True)
    chapter_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    paragraph_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    exact: Mapped[str] = mapped_column(Text, nullable=False)
    prefix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    suffix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    cfi: Mapped[str | None] = mapped_column(Text, nullable=True)
    short_gloss: Mapped[str] = mapped_column(Text, default="", nullable=False)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sentence_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    context_sentence: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags: Mapped[list[str]] = mapped_column(JSONB_COMPAT, default=list, nullable=False)
    extra_data: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT, default=dict, nullable=False)
    mastery_level: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ease_factor: Mapped[float] = mapped_column(Float, default=2.5, nullable=False)
    interval_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    review_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    next_review_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sync_scope: Mapped[str] = mapped_column(String(8), default="global", server_default="global", nullable=False)
    in_personal_review: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    preset_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSONB_COMPAT, nullable=True)
    starred: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    origin: Mapped[str] = mapped_column(String(16), default="external", nullable=False)  # external|user
    state: Mapped[str] = mapped_column(String(16), default="active", nullable=False)  # active|edited|deleted
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    book: Mapped[Book] = relationship(back_populates="annotations")

    __table_args__ = (
        Index("ix_annotations_book_chapter", "book_id", "chapter_index"),
        Index("ix_annotations_book_state", "book_id", "state"),
        Index("ix_annotations_book_starred", "book_id", "starred"),
        Index("ix_annotations_next_review", "book_id", "next_review_at"),
        Index("ix_annotations_book_review", "book_id", "in_personal_review"),
    )


class Link(Base):
    __tablename__ = "links"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=False,
    )
    link_type: Mapped[str] = mapped_column(String(64), default="coreference", nullable=False)
    label: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    color: Mapped[str] = mapped_column(String(32), default="#5C7C99", nullable=False)
    line_style: Mapped[str] = mapped_column(String(16), default="solid", nullable=False)  # solid|dashed
    from_chapter: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    from_pid: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    from_exact: Mapped[str] = mapped_column(Text, nullable=False)
    from_prefix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    from_suffix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    from_cfi: Mapped[str | None] = mapped_column(Text, nullable=True)
    to_chapter: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    to_pid: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    to_exact: Mapped[str] = mapped_column(Text, nullable=False)
    to_prefix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    to_suffix: Mapped[str] = mapped_column(Text, default="", nullable=False)
    to_cfi: Mapped[str | None] = mapped_column(Text, nullable=True)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    origin: Mapped[str] = mapped_column(String(16), default="external", nullable=False)
    state: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    book: Mapped[Book] = relationship(back_populates="links")

    __table_args__ = (
        Index("ix_links_book_from_chapter", "book_id", "from_chapter"),
        Index("ix_links_book_to_chapter", "book_id", "to_chapter"),
    )


class Entity(Base):
    __tablename__ = "entities"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(64), default="Character", nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    first_paragraph_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)

    book: Mapped[Book] = relationship(back_populates="entities")

    __table_args__ = (
        Index("ix_entities_book_name", "book_id", "name"),
    )


class ParagraphNote(Base):
    __tablename__ = "paragraph_notes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=False,
    )
    chapter_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    paragraph_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    summary_zh: Mapped[str] = mapped_column(Text, default="", nullable=False)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags: Mapped[list[str]] = mapped_column(JSONB_COMPAT, default=list, nullable=False)
    origin: Mapped[str] = mapped_column(String(16), default="user", nullable=False)
    state: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    book: Mapped[Book] = relationship(back_populates="paragraph_notes")

    __table_args__ = (
        Index("ix_paragraph_notes_book_loc", "book_id", "chapter_index", "paragraph_id"),
    )


class BookNote(Base):
    __tablename__ = "book_notes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    book_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("books.id", ondelete="CASCADE"),
        nullable=False,
    )
    scope: Mapped[str] = mapped_column(String(16), default="chapter", nullable=False)  # chapter|book
    chapter_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    title: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    note_type: Mapped[str] = mapped_column(String(32), default="summary", nullable=False)  # summary|retelling|reflection
    origin: Mapped[str] = mapped_column(String(16), default="user", nullable=False)
    state: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    book: Mapped[Book] = relationship(back_populates="book_notes")

    __table_args__ = (
        Index("ix_book_notes_book_scope", "book_id", "scope", "chapter_index"),
    )


class TTSCache(Base):
    __tablename__ = "tts_cache"

    cache_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    engine: Mapped[str] = mapped_column(String(32), nullable=False)
    voice: Mapped[str] = mapped_column(String(128), nullable=False)
    audio_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    word_timings: Mapped[list[dict[str, Any]]] = mapped_column(JSONB_COMPAT, default=list, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class CatalogImport(Base):
    """Last successful import. Keep the link after removal to avoid restoring deleted books."""
    __tablename__ = "catalog_imports"

    path: Mapped[str] = mapped_column(String(512), primary_key=True)
    book_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    revision: Mapped[str] = mapped_column(String(64), nullable=False)


class AppSetting(Base):
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


def seed_default_legend_categories(db: Session) -> None:
    existing_keys = set(
        db.scalars(
            select(LegendCategory.category_key).where(LegendCategory.book_id.is_(None))
        ).all()
    )
    added = False
    for item in DEFAULT_LEGEND_CATEGORIES:
        if item["category_key"] not in existing_keys:
            db.add(LegendCategory(book_id=None, **item))
            added = True
    if added:
        db.commit()
