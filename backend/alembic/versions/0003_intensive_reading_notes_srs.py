"""add annotation context/tags/extra_data/srs fields plus paragraph_notes and book_notes

Revision ID: 0003_intensive_reading_notes_srs
Revises: 0002_app_settings
Create Date: 2026-12-16 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0003_intensive_reading_notes_srs"
down_revision: Union[str, None] = "0002_app_settings"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    json_type = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
    empty_list_default = sa.text("'[]'::jsonb") if is_pg else sa.text("'[]'")
    empty_dict_default = sa.text("'{}'::jsonb") if is_pg else sa.text("'{}'")

    op.add_column(
        "annotations",
        sa.Column("context_sentence", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "annotations",
        sa.Column("tags", json_type, nullable=False, server_default=empty_list_default),
    )
    op.add_column(
        "annotations",
        sa.Column("extra_data", json_type, nullable=False, server_default=empty_dict_default),
    )
    op.add_column(
        "annotations",
        sa.Column("mastery_level", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "annotations",
        sa.Column("ease_factor", sa.Float(), nullable=False, server_default="2.5"),
    )
    op.add_column(
        "annotations",
        sa.Column("interval_days", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "annotations",
        sa.Column("review_count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "annotations",
        sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_annotations_next_review", "annotations", ["book_id", "next_review_at"])

    op.create_table(
        "paragraph_notes",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "book_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("books.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("chapter_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("paragraph_id", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("summary_zh", sa.Text(), nullable=False, server_default=""),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("tags", json_type, nullable=False, server_default=empty_list_default),
        sa.Column("origin", sa.String(length=16), nullable=False, server_default="user"),
        sa.Column("state", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_paragraph_notes_book_loc",
        "paragraph_notes",
        ["book_id", "chapter_index", "paragraph_id"],
    )

    op.create_table(
        "book_notes",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "book_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("books.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("scope", sa.String(length=16), nullable=False, server_default="chapter"),
        sa.Column("chapter_index", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column("note_type", sa.String(length=32), nullable=False, server_default="summary"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_book_notes_book_scope",
        "book_notes",
        ["book_id", "scope", "chapter_index"],
    )


def downgrade() -> None:
    op.drop_index("ix_book_notes_book_scope", table_name="book_notes")
    op.drop_table("book_notes")
    op.drop_index("ix_paragraph_notes_book_loc", table_name="paragraph_notes")
    op.drop_table("paragraph_notes")

    op.drop_index("ix_annotations_next_review", table_name="annotations")
    with op.batch_alter_table("annotations") as batch_op:
        batch_op.drop_column("next_review_at")
        batch_op.drop_column("review_count")
        batch_op.drop_column("interval_days")
        batch_op.drop_column("ease_factor")
        batch_op.drop_column("mastery_level")
        batch_op.drop_column("extra_data")
        batch_op.drop_column("tags")
        batch_op.drop_column("context_sentence")
