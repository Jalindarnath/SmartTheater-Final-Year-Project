"""Multi-tenant theater-owned platform schema extensions.

Adds:
- Extended user_role enum values (Super Admin, Theater Admin, Theater Manager,
  Booking Staff, Ticket Validator) and users.theater_id
- Theater branding/profile/status columns and unique slug
- Movie theater ownership, release_date, banner_url, showing_status
- Show platinum_price, weekend_multiplier, buffer_minutes, booking window, show_status
- Booking theater_id, booking_source, qr_token, checked_in_at, checked_in_by
- DiscountCode theater_id
- SupportTicket theater_id
"""
from typing import Sequence, Union
import re
import uuid

from alembic import op
import sqlalchemy as sa

revision: str = "0009_multitenant_theater"
down_revision: Union[str, Sequence[str], None] = "0008_theater_city"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _slugify(value: str) -> str:
    text = (value or "theater").lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:140] or "theater"


def upgrade() -> None:
    # 1. Extend PostgreSQL native user_role enum (must run outside transaction on PG)
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for role_value in (
                "Super Admin",
                "Theater Admin",
                "Theater Manager",
                "Booking Staff",
                "Ticket Validator",
            ):
                op.execute(f"ALTER TYPE user_role ADD VALUE IF NOT EXISTS '{role_value}'")

    # 2. Users: theater_id
    op.add_column("users", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.create_index("ix_users_theater_id", "users", ["theater_id"])
    op.create_foreign_key(
        "fk_users_theater_id",
        "users",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 3. Theaters: profile, branding, status, slug
    op.add_column("theaters", sa.Column("slug", sa.String(length=160), nullable=True))
    op.add_column("theaters", sa.Column("logo_url", sa.String(length=500), nullable=True))
    op.add_column("theaters", sa.Column("banner_url", sa.String(length=500), nullable=True))
    op.add_column("theaters", sa.Column("description", sa.Text(), nullable=True))
    op.add_column("theaters", sa.Column("contact_phone", sa.String(length=40), nullable=True))
    op.add_column("theaters", sa.Column("contact_email", sa.String(length=255), nullable=True))
    op.add_column("theaters", sa.Column("website_url", sa.String(length=500), nullable=True))
    op.add_column("theaters", sa.Column("facilities", sa.JSON(), nullable=True))
    op.add_column("theaters", sa.Column("operating_hours", sa.String(length=200), nullable=True))
    op.add_column("theaters", sa.Column("brand_color", sa.String(length=30), nullable=True))
    op.add_column(
        "theaters",
        sa.Column("status", sa.String(length=30), nullable=False, server_default="Active"),
    )
    op.create_index("ix_theaters_slug", "theaters", ["slug"], unique=True)

    # 4. Movies: theater_id, release_date, banner_url, showing_status
    op.add_column("movies", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.add_column("movies", sa.Column("release_date", sa.String(length=20), nullable=True))
    op.add_column("movies", sa.Column("banner_url", sa.String(length=500), nullable=True))
    op.add_column(
        "movies",
        sa.Column("showing_status", sa.String(length=30), nullable=False, server_default="now_showing"),
    )
    op.create_index("ix_movies_theater_id", "movies", ["theater_id"])
    op.create_foreign_key(
        "fk_movies_theater_id",
        "movies",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 5. Shows: platinum_price, weekend_multiplier, buffer_minutes, booking window, show_status
    op.add_column(
        "shows",
        sa.Column("platinum_price", sa.Float(), nullable=False, server_default="450.0"),
    )
    op.add_column(
        "shows",
        sa.Column("weekend_multiplier", sa.Float(), nullable=False, server_default="1.0"),
    )
    op.add_column(
        "shows",
        sa.Column("buffer_minutes", sa.Integer(), nullable=False, server_default="15"),
    )
    op.add_column("shows", sa.Column("booking_open_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("shows", sa.Column("booking_close_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "shows",
        sa.Column("show_status", sa.String(length=30), nullable=False, server_default="Active"),
    )

    # 6. Discount codes: theater_id
    op.add_column("discount_codes", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.create_index("ix_discount_codes_theater_id", "discount_codes", ["theater_id"])
    op.create_foreign_key(
        "fk_discount_codes_theater_id",
        "discount_codes",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 7. Bookings: theater_id, booking_source, qr_token, checked_in_at, checked_in_by
    op.add_column("bookings", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.add_column(
        "bookings",
        sa.Column("booking_source", sa.String(length=20), nullable=False, server_default="online"),
    )
    op.add_column("bookings", sa.Column("qr_token", sa.String(length=80), nullable=True))
    op.add_column("bookings", sa.Column("checked_in_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("bookings", sa.Column("checked_in_by", sa.String(length=36), nullable=True))
    op.create_index("ix_bookings_theater_id", "bookings", ["theater_id"])
    op.create_index("ix_bookings_qr_token", "bookings", ["qr_token"], unique=True)
    op.create_foreign_key(
        "fk_bookings_theater_id",
        "bookings",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_bookings_checked_in_by",
        "bookings",
        "users",
        ["checked_in_by"],
        ["id"],
        ondelete="SET NULL",
    )

    # 8. Support tickets: theater_id
    op.add_column("support_tickets", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.create_index("ix_support_tickets_theater_id", "support_tickets", ["theater_id"])
    op.create_foreign_key(
        "fk_support_tickets_theater_id",
        "support_tickets",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 9. Backfill theater slugs (unique)
    theaters = bind.execute(sa.text("SELECT id, name, city FROM theaters WHERE slug IS NULL")).fetchall()
    used_slugs = {
        r[0]
        for r in bind.execute(sa.text("SELECT slug FROM theaters WHERE slug IS NOT NULL")).fetchall()
    }
    for tid, name, city in theaters:
        base = _slugify(f"{name}-{city}" if city and city.lower() not in (name or "").lower() else name)
        candidate = base
        counter = 2
        while candidate in used_slugs:
            candidate = f"{base}-{counter}"
            counter += 1
        used_slugs.add(candidate)
        bind.execute(
            sa.text("UPDATE theaters SET slug = :slug WHERE id = :id"),
            {"slug": candidate, "id": tid},
        )

    # 10. Backfill bookings.theater_id from booking_items -> shows -> screens
    bind.execute(
        sa.text(
            """
            UPDATE bookings b
            SET theater_id = sub.theater_id
            FROM (
                SELECT DISTINCT ON (bi.booking_id) bi.booking_id, sc.theater_id
                FROM booking_items bi
                JOIN shows sh ON sh.id = bi.show_id
                JOIN screens sc ON sc.id = sh.screen_id
            ) sub
            WHERE b.id = sub.booking_id AND b.theater_id IS NULL
            """
        )
    ) if bind.dialect.name == "postgresql" else None

    # 11. Backfill bookings.qr_token for existing bookings
    booking_rows = bind.execute(sa.text("SELECT id FROM bookings WHERE qr_token IS NULL")).fetchall()
    for (bid,) in booking_rows:
        bind.execute(
            sa.text("UPDATE bookings SET qr_token = :tok WHERE id = :id"),
            {"tok": f"ST-{uuid.uuid4().hex[:24].upper()}", "id": bid},
        )

    # 12. Backfill support_tickets.theater_id from linked bookings
    bind.execute(
        sa.text(
            """
            UPDATE support_tickets st
            SET theater_id = b.theater_id
            FROM bookings b
            WHERE st.booking_id = b.id AND st.theater_id IS NULL AND b.theater_id IS NOT NULL
            """
        )
    ) if bind.dialect.name == "postgresql" else None


def downgrade() -> None:
    op.drop_constraint("fk_support_tickets_theater_id", "support_tickets", type_="foreignkey")
    op.drop_index("ix_support_tickets_theater_id", table_name="support_tickets")
    op.drop_column("support_tickets", "theater_id")

    op.drop_constraint("fk_bookings_checked_in_by", "bookings", type_="foreignkey")
    op.drop_constraint("fk_bookings_theater_id", "bookings", type_="foreignkey")
    op.drop_index("ix_bookings_qr_token", table_name="bookings")
    op.drop_index("ix_bookings_theater_id", table_name="bookings")
    op.drop_column("bookings", "checked_in_by")
    op.drop_column("bookings", "checked_in_at")
    op.drop_column("bookings", "qr_token")
    op.drop_column("bookings", "booking_source")
    op.drop_column("bookings", "theater_id")

    op.drop_constraint("fk_discount_codes_theater_id", "discount_codes", type_="foreignkey")
    op.drop_index("ix_discount_codes_theater_id", table_name="discount_codes")
    op.drop_column("discount_codes", "theater_id")

    op.drop_column("shows", "show_status")
    op.drop_column("shows", "booking_close_at")
    op.drop_column("shows", "booking_open_at")
    op.drop_column("shows", "buffer_minutes")
    op.drop_column("shows", "weekend_multiplier")
    op.drop_column("shows", "platinum_price")

    op.drop_constraint("fk_movies_theater_id", "movies", type_="foreignkey")
    op.drop_index("ix_movies_theater_id", table_name="movies")
    op.drop_column("movies", "showing_status")
    op.drop_column("movies", "banner_url")
    op.drop_column("movies", "release_date")
    op.drop_column("movies", "theater_id")

    op.drop_index("ix_theaters_slug", table_name="theaters")
    op.drop_column("theaters", "status")
    op.drop_column("theaters", "brand_color")
    op.drop_column("theaters", "operating_hours")
    op.drop_column("theaters", "facilities")
    op.drop_column("theaters", "website_url")
    op.drop_column("theaters", "contact_email")
    op.drop_column("theaters", "contact_phone")
    op.drop_column("theaters", "description")
    op.drop_column("theaters", "banner_url")
    op.drop_column("theaters", "logo_url")
    op.drop_column("theaters", "slug")

    op.drop_constraint("fk_users_theater_id", "users", type_="foreignkey")
    op.drop_index("ix_users_theater_id", table_name="users")
    op.drop_column("users", "theater_id")
