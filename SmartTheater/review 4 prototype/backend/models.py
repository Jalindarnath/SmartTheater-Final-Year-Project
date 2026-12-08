"""
SQLAlchemy ORM models for Movies, Shows, Seats, Bookings, and Support Tickets.
"""

import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Integer, Float, Text, Boolean, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from database import Base

class Movie(Base):
    __tablename__ = "movies"

    id = Column(String(64), primary_key=True)
    title = Column(String(200), nullable=False)
    genre = Column(String(100), nullable=False)
    language = Column(String(60), default="English")
    certification = Column(String(30), default="U/A")
    duration_minutes = Column(Integer, default=120)
    rating = Column(Float, default=8.5)
    tag = Column(String(100), nullable=True)
    poster_url = Column(String(500), nullable=False)
    description = Column(Text, nullable=False)

    shows = relationship("Show", back_populates="movie", cascade="all, delete-orphan")


class Show(Base):
    __tablename__ = "shows"

    id = Column(String(64), primary_key=True)
    movie_id = Column(String(64), ForeignKey("movies.id"), nullable=False)
    theater_name = Column(String(150), nullable=False)
    location = Column(String(200), nullable=True)
    screen_name = Column(String(100), nullable=False)
    show_datetime = Column(String(100), nullable=False)
    format = Column(String(100), default="IMAX 2D · English")
    standard_price = Column(Float, default=220.0)
    premium_price = Column(Float, default=320.0)

    movie = relationship("Movie", back_populates="shows")
    seats = relationship("Seat", back_populates="show", cascade="all, delete-orphan")
    bookings = relationship("Booking", back_populates="show")


class Seat(Base):
    __tablename__ = "seats"

    id = Column(String(100), primary_key=True)
    show_id = Column(String(64), ForeignKey("shows.id"), nullable=False)
    row_label = Column(String(5), nullable=False)
    seat_number = Column(Integer, nullable=False)
    seat_label = Column(String(10), nullable=False)
    seat_type = Column(String(20), default="standard")  # standard | premium
    price = Column(Float, nullable=False)
    is_booked = Column(Boolean, default=False)

    show = relationship("Show", back_populates="seats")


class Booking(Base):
    __tablename__ = "bookings"

    id = Column(String(64), primary_key=True)
    booking_ref = Column(String(50), unique=True, nullable=False, index=True)
    show_id = Column(String(64), ForeignKey("shows.id"), nullable=False)
    movie_title = Column(String(200), nullable=False)
    theater_name = Column(String(150), nullable=False)
    screen_name = Column(String(100), nullable=False)
    show_datetime = Column(String(100), nullable=False)
    seats_summary = Column(String(250), nullable=False)
    seats_json = Column(Text, nullable=False)
    total_amount = Column(Float, nullable=False)
    customer_name = Column(String(120), nullable=False)
    customer_email = Column(String(255), nullable=False)
    customer_mobile = Column(String(30), nullable=True)
    status = Column(String(40), default="Confirmed")
    created_at = Column(String(30), nullable=False)

    show = relationship("Show", back_populates="bookings")


class SupportTicket(Base):
    __tablename__ = "tickets"

    id = Column(String(64), primary_key=True)
    reference = Column(String(50), unique=True, nullable=False, index=True)
    booking_ref = Column(String(50), nullable=True)
    customer_name = Column(String(120), nullable=False)
    customer_email = Column(String(255), nullable=False)
    subject = Column(String(300), nullable=False)
    description = Column(Text, nullable=False)
    category = Column(String(80), nullable=False)
    priority = Column(String(40), nullable=False)
    assigned_team = Column(String(100), nullable=False)
    status = Column(String(40), default="Open")
    confidence = Column(Float, default=0.90)
    explanation = Column(Text, nullable=True)
    sentiment = Column(String(30), default="Neutral")  # Positive | Neutral | Negative (Gemini API)
    ai_summary = Column(Text, nullable=True)           # Executive Summary (Gemini API)
    created_at = Column(String(30), nullable=False)
    updated_at = Column(String(30), nullable=False)
