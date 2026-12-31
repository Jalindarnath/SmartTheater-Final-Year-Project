"""
Movie and MovieEmbedding models — stores movie catalog and pgvector semantic embeddings.
Posters stored as URL strings (local path or external URL).
"""

import uuid
from datetime import datetime, timezone
from pgvector.sqlalchemy import Vector
from sqlalchemy import Column, String, Integer, Float, Boolean, DateTime, Text, ForeignKey, JSON
from sqlalchemy.orm import relationship

from app.db.session import Base

MOVIE_EMBEDDING_DIM = 384


class Movie(Base):
    __tablename__ = "movies"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    theater_id = Column(String(36), ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True, index=True)
    title = Column(String(200), nullable=False, index=True)
    description = Column(Text, nullable=True)
    genre = Column(String(100), nullable=True)           # e.g., "Sci-fi, Adventure"
    language = Column(String(50), nullable=False, default="English")
    duration_minutes = Column(Integer, nullable=False)   # runtime in minutes
    release_date = Column(String(20), nullable=True)     # ISO date YYYY-MM-DD
    rating = Column(Float, nullable=True)                # audience rating out of 10
    rating_count = Column(Integer, nullable=True, default=0)
    certification = Column(String(20), nullable=True)    # e.g., "U/A 13+"
    director = Column(String(150), nullable=True)
    cast = Column(String(500), nullable=True)            # comma-separated lead actors
    format = Column(String(50), nullable=True)           # IMAX 2D | Dolby Atmos | 2D
    poster_url = Column(String(500), nullable=True)      # relative path or URL
    banner_url = Column(String(500), nullable=True)      # wide cover banner URL
    trailer_url = Column(String(500), nullable=True)
    showing_status = Column(String(30), nullable=False, default="now_showing")  # now_showing | upcoming
    is_active = Column(Boolean, default=True)
    critics_choice = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    # Relationships
    shows = relationship("Show", back_populates="movie", lazy="dynamic")
    embedding = relationship(
        "MovieEmbedding",
        back_populates="movie",
        uselist=False,
        cascade="all, delete-orphan",
    )


class MovieEmbedding(Base):
    """Stores pgvector embeddings for semantic movie search and recommendations."""
    __tablename__ = "movie_embeddings"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    movie_id = Column(
        String(36),
        ForeignKey("movies.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    embedding = Column(
        Vector(MOVIE_EMBEDDING_DIM).with_variant(JSON(), "sqlite"),
        nullable=False,
    )
    model_name = Column(String(100), nullable=False, default="all-MiniLM-L6-v2")
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    movie = relationship("Movie", back_populates="embedding")
