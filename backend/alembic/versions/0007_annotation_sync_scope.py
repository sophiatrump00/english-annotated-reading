"""Persist the scope of a personal mark independently of its review status."""

from alembic import op
import sqlalchemy as sa

revision = "0007_annotation_sync_scope"
down_revision = "0006_book_note_origin_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "annotations",
        sa.Column("sync_scope", sa.String(8), nullable=False, server_default="global"),
    )


def downgrade() -> None:
    with op.batch_alter_table("annotations") as batch:
        batch.drop_column("sync_scope")
