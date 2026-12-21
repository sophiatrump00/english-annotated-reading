"""Add origin and state columns to book_notes for safe backup restore and pack updates.

Revision ID: 0006_book_note_origin_state
Revises: 0005_reading_upgrade_features
Create Date: 2026-12-21 13:50:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_book_note_origin_state"
down_revision: Union[str, None] = "0005_reading_upgrade_features"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "book_notes",
        sa.Column("origin", sa.String(length=16), nullable=False, server_default="user"),
    )
    op.add_column(
        "book_notes",
        sa.Column("state", sa.String(length=16), nullable=False, server_default="active"),
    )


def downgrade() -> None:
    with op.batch_alter_table("book_notes") as batch_op:
        batch_op.drop_column("state")
        batch_op.drop_column("origin")
