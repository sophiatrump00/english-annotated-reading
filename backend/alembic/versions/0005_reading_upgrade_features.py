"""Add pack_version, in_personal_review, and preset_snapshot for reading upgrade.

Revision ID: 0005_reading_upgrade_features
Revises: 0004_catalog_imports
Create Date: 2026-12-21 09:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0005_reading_upgrade_features"
down_revision: Union[str, None] = "0004_catalog_imports"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = bind.dialect.name == "postgresql"
    json_type = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

    op.add_column(
        "books",
        sa.Column("pack_version", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "annotations",
        sa.Column(
            "in_personal_review",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false") if is_pg else sa.text("0"),
        ),
    )
    op.add_column(
        "annotations",
        sa.Column("preset_snapshot", json_type, nullable=True),
    )
    op.create_index(
        "ix_annotations_book_review",
        "annotations",
        ["book_id", "in_personal_review"],
    )

    # Preserve existing personal learning history while keeping bulk untouched
    # external annotations out of the personal review queue by default.
    true_lit = "TRUE" if is_pg else "1"
    op.execute(
        sa.text(
            f"""
            UPDATE annotations
            SET in_personal_review = {true_lit}
            WHERE origin = 'user'
               OR review_count > 0
               OR mastery_level > 0
               OR next_review_at IS NOT NULL
               OR (starred = {true_lit} AND category_key IN ('vocab', 'idiom', 'nuance'))
            """
        )
    )


def downgrade() -> None:
    op.drop_index("ix_annotations_book_review", table_name="annotations")
    with op.batch_alter_table("annotations") as batch_op:
        batch_op.drop_column("preset_snapshot")
        batch_op.drop_column("in_personal_review")
    with op.batch_alter_table("books") as batch_op:
        batch_op.drop_column("pack_version")
