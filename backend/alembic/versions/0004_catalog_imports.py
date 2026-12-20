"""Record catalog versions separately from the reader's book and progress."""
from alembic import op
import sqlalchemy as sa

revision = "0004_catalog_imports"
down_revision = "0003_intensive_reading_notes_srs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "catalog_imports",
        sa.Column("path", sa.String(512), primary_key=True),
        sa.Column("book_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("revision", sa.String(64), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("catalog_imports")
