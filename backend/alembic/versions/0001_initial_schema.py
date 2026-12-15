"""initial 6 core tables

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-14 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    json_type = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

    op.create_table(
        "books",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("title", sa.String(length=500), nullable=False),
        sa.Column("author", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("generation_mode", sa.String(length=32), nullable=False, server_default="article"),
        sa.Column("epub_path", sa.String(length=1024), nullable=False),
        sa.Column("content_fingerprint", sa.String(length=128), nullable=False, server_default=""),
        sa.Column("reading_progress", json_type, nullable=False),
        sa.Column("preferences", json_type, nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="ready"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "legend_categories",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("book_id", sa.Uuid(as_uuid=True), sa.ForeignKey("books.id", ondelete="CASCADE"), nullable=True),
        sa.Column("category_key", sa.String(length=64), nullable=False),
        sa.Column("label", sa.String(length=128), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("color", sa.String(length=32), nullable=False, server_default="#5C7C99"),
        sa.Column("style", sa.String(length=32), nullable=False, server_default="underline"),
        sa.Column("show_in_immersive", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("show_in_intensive", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("visible", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_legend_book_key", "legend_categories", ["book_id", "category_key"])

    op.create_table(
        "annotations",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("book_id", sa.Uuid(as_uuid=True), sa.ForeignKey("books.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category_key", sa.String(length=64), nullable=False, server_default="vocab"),
        sa.Column("style", sa.String(length=32), nullable=True),
        sa.Column("chapter_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("paragraph_id", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("exact", sa.Text(), nullable=False),
        sa.Column("prefix", sa.Text(), nullable=False, server_default=""),
        sa.Column("suffix", sa.Text(), nullable=False, server_default=""),
        sa.Column("cfi", sa.Text(), nullable=True),
        sa.Column("short_gloss", sa.Text(), nullable=False, server_default=""),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("sentence_zh", sa.Text(), nullable=False, server_default=""),
        sa.Column("starred", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("origin", sa.String(length=16), nullable=False, server_default="external"),
        sa.Column("state", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_annotations_book_chapter", "annotations", ["book_id", "chapter_index"])
    op.create_index("ix_annotations_book_state", "annotations", ["book_id", "state"])
    op.create_index("ix_annotations_book_starred", "annotations", ["book_id", "starred"])

    op.create_table(
        "links",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("book_id", sa.Uuid(as_uuid=True), sa.ForeignKey("books.id", ondelete="CASCADE"), nullable=False),
        sa.Column("link_type", sa.String(length=64), nullable=False, server_default="coreference"),
        sa.Column("label", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("color", sa.String(length=32), nullable=False, server_default="#5C7C99"),
        sa.Column("line_style", sa.String(length=16), nullable=False, server_default="solid"),
        sa.Column("from_chapter", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("from_pid", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("from_exact", sa.Text(), nullable=False),
        sa.Column("from_prefix", sa.Text(), nullable=False, server_default=""),
        sa.Column("from_suffix", sa.Text(), nullable=False, server_default=""),
        sa.Column("from_cfi", sa.Text(), nullable=True),
        sa.Column("to_chapter", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("to_pid", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("to_exact", sa.Text(), nullable=False),
        sa.Column("to_prefix", sa.Text(), nullable=False, server_default=""),
        sa.Column("to_suffix", sa.Text(), nullable=False, server_default=""),
        sa.Column("to_cfi", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("origin", sa.String(length=16), nullable=False, server_default="external"),
        sa.Column("state", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_links_book_from_chapter", "links", ["book_id", "from_chapter"])
    op.create_index("ix_links_book_to_chapter", "links", ["book_id", "to_chapter"])

    op.create_table(
        "entities",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("book_id", sa.Uuid(as_uuid=True), sa.ForeignKey("books.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("entity_type", sa.String(length=64), nullable=False, server_default="Character"),
        sa.Column("summary", sa.Text(), nullable=False, server_default=""),
        sa.Column("first_paragraph_id", sa.String(length=64), nullable=False, server_default=""),
    )
    op.create_index("ix_entities_book_name", "entities", ["book_id", "name"])

    op.create_table(
        "tts_cache",
        sa.Column("cache_key", sa.String(length=128), primary_key=True, nullable=False),
        sa.Column("engine", sa.String(length=32), nullable=False),
        sa.Column("voice", sa.String(length=128), nullable=False),
        sa.Column("audio_path", sa.String(length=1024), nullable=False),
        sa.Column("word_timings", json_type, nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("tts_cache")
    op.drop_index("ix_entities_book_name", table_name="entities")
    op.drop_table("entities")
    op.drop_index("ix_links_book_to_chapter", table_name="links")
    op.drop_index("ix_links_book_from_chapter", table_name="links")
    op.drop_table("links")
    op.drop_index("ix_annotations_book_starred", table_name="annotations")
    op.drop_index("ix_annotations_book_state", table_name="annotations")
    op.drop_index("ix_annotations_book_chapter", table_name="annotations")
    op.drop_table("annotations")
    op.drop_index("ix_legend_book_key", table_name="legend_categories")
    op.drop_table("legend_categories")
    op.drop_table("books")
