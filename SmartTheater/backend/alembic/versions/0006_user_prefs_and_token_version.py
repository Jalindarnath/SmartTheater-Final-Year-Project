"""Add user.token_version, user.grace_jti, and user.preferences

Revision ID: 0006_user_prefs_and_token_version
Revises: 0005_phase_b5_ticket_pipeline
Create Date: 2026-12-07 08:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_user_prefs_and_token_version"
down_revision: Union[str, Sequence[str], None] = "0005_phase_b5_ticket_pipeline"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("token_version", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("users", sa.Column("grace_jti", sa.String(length=64), nullable=True))
    op.add_column("users", sa.Column("preferences", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "preferences")
    op.drop_column("users", "grace_jti")
    op.drop_column("users", "token_version")

