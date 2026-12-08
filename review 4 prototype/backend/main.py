"""
SmartTheater FastAPI Application
Independent Review Prototype Backend
Framework: FastAPI (Python)
Database: PostgreSQL (with automatic SQLite fallback)
AI Integration: Google Gemini API for Sentiment Analysis & Issue Summarization
"""

import os
import json
import uuid
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any

from fastapi import FastAPI, Depends, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from database import engine, Base, get_db, ACTIVE_DATABASE_URL
from models import Movie, Show, Seat, Booking, SupportTicket
from seed_data import seed_database
from triage_service import classify_ticket
from gemini_service import analyze_ticket_with_gemini

# Initialize Database Schema & Seed Data
Base.metadata.create_all(bind=engine)
with Session(bind=engine) as seed_session:
    seed_database(seed_session)

app = FastAPI(
    title="SmartTheater FastAPI Backend",
    version="2.0.0",
    description="FastAPI backend with PostgreSQL support and Gemini AI sentiment analysis & summarization."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Schemas ───────────────────────────────────────────────────────────────────

class BookingRequest(BaseModel):
    show_id: str
    seat_labels: Optional[List[str]] = None
    seat_ids: Optional[List[str]] = None
    customer_name: str
    customer_email: str
    customer_mobile: Optional[str] = None


class TicketCreateRequest(BaseModel):
    subject: str
    description: str
    booking_reference: Optional[str] = None
    booking_ref: Optional[str] = None
    customer_name: Optional[str] = "Customer"
    customer_email: Optional[str] = "customer@example.com"


class TicketStatusUpdate(BaseModel):
    status: str


# ── API Endpoints ─────────────────────────────────────────────────────────────

@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "service": "SmartTheater FastAPI Backend",
        "framework": "FastAPI (Python)",
        "database": "PostgreSQL / SQLite (Active: " + ("PostgreSQL" if "postgres" in ACTIVE_DATABASE_URL else "SQLite") + ")",
        "gemini_api_configured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "timestamp": datetime.now(timezone.utc).isoformat()
    }


# ── Movies ────────────────────────────────────────────────────────────────────

@app.get("/api/movies")
def get_movies(db: Session = Depends(get_db)):
    movies = db.query(Movie).all()
    result = []
    for m in movies:
        shows_list = [
            {
                "id": s.id,
                "theater_name": s.theater_name,
                "screen_name": s.screen_name,
                "show_datetime": s.show_datetime,
                "show_time": s.show_datetime.split("·")[-1].strip() if "·" in s.show_datetime else s.show_datetime,
                "show_date": s.show_datetime.split("·")[0].strip() if "·" in s.show_datetime else "",
                "format": s.format,
                "standard_price": s.standard_price,
                "premium_price": s.premium_price,
            }
            for s in m.shows
        ]
        result.append({
            "id": m.id,
            "title": m.title,
            "genre": m.genre,
            "language": m.language,
            "certification": m.certification,
            "duration": f"{m.duration_minutes} min",
            "duration_minutes": m.duration_minutes,
            "rating": m.rating,
            "tag": m.tag,
            "poster_url": m.poster_url,
            "description": m.description,
            "shows": shows_list,
        })
    return result


@app.get("/api/movies/{movie_id}")
def get_movie_detail(movie_id: str, db: Session = Depends(get_db)):
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    return movie


# ── Shows & Seating Layout ───────────────────────────────────────────────────

@app.get("/api/shows/{show_id}/seats")
def get_show_seats(show_id: str, db: Session = Depends(get_db)):
    show = db.query(Show).filter(Show.id == show_id).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")

    seats = (
        db.query(Seat)
        .filter(Seat.show_id == show_id)
        .order_by(Seat.row_label.asc(), Seat.seat_number.asc())
        .all()
    )

    return {
        "show": {
            "id": show.id,
            "movie_id": show.movie_id,
            "movie_title": show.movie.title if show.movie else "",
            "theater_name": show.theater_name,
            "location": show.location,
            "screen_name": show.screen_name,
            "show_datetime": show.show_datetime,
            "show_time": show.show_datetime.split("·")[-1].strip() if "·" in show.show_datetime else show.show_datetime,
            "show_date": show.show_datetime.split("·")[0].strip() if "·" in show.show_datetime else "",
            "standard_price": show.standard_price,
            "premium_price": show.premium_price,
        },
        "movie": {
            "id": show.movie.id if show.movie else "",
            "title": show.movie.title if show.movie else "",
            "poster_url": show.movie.poster_url if show.movie else "",
        },
        "seats": [
            {
                "id": s.id,
                "row_label": s.row_label,
                "seat_number": s.seat_number,
                "seat_label": s.seat_label,
                "seat_type": s.seat_type,
                "price": s.price,
                "is_booked": s.is_booked,
            }
            for s in seats
        ],
    }


# ── Bookings & Atomic Concurrency ─────────────────────────────────────────────

@app.post("/api/bookings", status_code=status.HTTP_201_CREATED)
def create_booking(payload: BookingRequest, db: Session = Depends(get_db)):
    inputs = payload.seat_labels or payload.seat_ids or []
    if not inputs:
        raise HTTPException(status_code=400, detail="At least one seat must be selected.")

    show = db.query(Show).filter(Show.id == payload.show_id).first()
    if not show:
        raise HTTPException(status_code=404, detail="Specified show not found.")

    # Match seats by either seat_label (e.g. 'A3') or id (e.g. 'show-orbit-cinepolis-730-A3')
    seats_to_book = (
        db.query(Seat)
        .filter(
            Seat.show_id == payload.show_id,
            (Seat.seat_label.in_(inputs) | Seat.id.in_(inputs))
        )
        .all()
    )

    if len(seats_to_book) != len(inputs):
        raise HTTPException(status_code=400, detail="One or more selected seats do not exist.")

    # Concurrency Collision Check
    already_booked = [s for s in seats_to_book if s.is_booked]
    if already_booked:
        conflict_str = ", ".join(s.seat_label for s in already_booked)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Seat(s) {conflict_str} are already booked. Please choose available seats."
        )

    # Calculate pricing
    subtotal = sum(s.price for s in seats_to_book)
    convenience_fee = 40.0
    gst = round(convenience_fee * 0.18, 2)
    total_amount = round(subtotal + convenience_fee + gst, 2)

    now = datetime.now()
    yy = str(now.year)[-2:]
    mm = str(now.month).zfill(2)
    dd = str(now.day).zfill(2)
    import random
    rand_suffix = random.randint(1000, 9999)
    booking_ref = f"ST-{yy}{mm}{dd}-{rand_suffix}"
    booking_id = f"booking-{int(now.timestamp() * 1000)}"
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")

    # Atomic Reservation inside transaction
    try:
        for s in seats_to_book:
            s.is_booked = True

        seats_summary = ", ".join(s.seat_label for s in seats_to_book)
        seats_data = [
            {"id": s.id, "seat_label": s.seat_label, "seat_number": s.seat_number, "seat_type": s.seat_type, "price": s.price}
            for s in seats_to_book
        ]

        booking = Booking(
            id=booking_id,
            booking_ref=booking_ref,
            show_id=show.id,
            movie_title=show.movie.title if show.movie else "Cinema Film",
            theater_name=show.theater_name,
            screen_name=show.screen_name,
            show_datetime=show.show_datetime,
            seats_summary=seats_summary,
            seats_json=json.dumps(seats_data),
            total_amount=total_amount,
            customer_name=payload.customer_name or "Rahul Sharma",
            customer_email=payload.customer_email or "rahul@example.com",
            customer_mobile=payload.customer_mobile or "9876543210",
            status="Confirmed",
            created_at=now_str
        )
        db.add(booking)
        db.commit()
        db.refresh(booking)

        booking_obj = {
            "id": booking.id,
            "booking_ref": booking.booking_ref,
            "booking_reference": booking.booking_ref,
            "movie_title": booking.movie_title,
            "theater_name": booking.theater_name,
            "screen_name": booking.screen_name,
            "show_datetime": booking.show_datetime,
            "seats": seats_data,
            "seats_summary": booking.seats_summary,
            "total_amount": booking.total_amount,
            "customer_name": booking.customer_name,
            "customer_email": booking.customer_email,
            "status": booking.status,
            "created_at": booking.created_at,
            "movie": {"title": booking.movie_title},
            "show": {
                "theater_name": booking.theater_name,
                "screen_name": booking.screen_name,
                "show_time": booking.show_datetime,
                "show_date": booking.show_datetime.split("·")[0].strip() if "·" in booking.show_datetime else "",
            }
        }

        return {
            "message": "Booking confirmed successfully.",
            "booking": booking_obj,
            "id": booking.id,
            "booking_reference": booking.booking_ref,
            "total_amount": booking.total_amount
        }
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Booking failed: {str(e)}")


@app.get("/api/bookings/{booking_id}")
def get_booking(booking_id: str, db: Session = Depends(get_db)):
    booking = (
        db.query(Booking)
        .filter((Booking.id == booking_id) | (Booking.booking_ref == booking_id))
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")

    try:
        seats_list = json.loads(booking.seats_json)
    except Exception:
        seats_list = []

    return {
        "id": booking.id,
        "booking_ref": booking.booking_ref,
        "booking_reference": booking.booking_ref,
        "movie_title": booking.movie_title,
        "theater_name": booking.theater_name,
        "screen_name": booking.screen_name,
        "show_datetime": booking.show_datetime,
        "seats": seats_list,
        "seats_summary": booking.seats_summary,
        "total_amount": booking.total_amount,
        "customer_name": booking.customer_name,
        "customer_email": booking.customer_email,
        "status": booking.status,
        "created_at": booking.created_at,
        "movie": {"title": booking.movie_title},
        "show": {
            "theater_name": booking.theater_name,
            "screen_name": booking.screen_name,
            "show_time": booking.show_datetime,
            "show_date": booking.show_datetime.split("·")[0].strip() if "·" in booking.show_datetime else "",
        }
    }


# ── Support Tickets & Gemini API Sentiment / Summary ──────────────────────────

@app.post("/api/tickets", status_code=status.HTTP_201_CREATED)
def create_ticket(payload: TicketCreateRequest, db: Session = Depends(get_db)):
    if not payload.subject.strip() or not payload.description.strip():
        raise HTTPException(status_code=400, detail="Subject and description are required.")

    # 1. Rule-based Triage & Routing
    triage_result = classify_ticket(payload.subject, payload.description)

    # 2. Gemini API AI Sentiment Analysis & Summarization
    gemini_data = analyze_ticket_with_gemini(payload.subject, payload.description)
    sentiment = gemini_data.get("sentiment", "Neutral")
    ai_summary = gemini_data.get("summary", "")

    # Sequential Reference Generation like ST-1049, ST-1050
    all_refs = db.query(SupportTicket.reference).all()
    max_num = 1048
    for (ref,) in all_refs:
        if ref and ref.startswith("ST-"):
            try:
                num = int(ref.replace("ST-", ""))
                if num > max_num:
                    max_num = num
            except ValueError:
                pass
    new_reference = f"ST-{max_num + 1}"

    ticket_id = f"ticket-{int(datetime.now().timestamp() * 1000)}"
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    ticket = SupportTicket(
        id=ticket_id,
        reference=new_reference,
        booking_ref=payload.booking_reference or payload.booking_ref,
        customer_name=payload.customer_name or "Customer",
        customer_email=payload.customer_email or "customer@example.com",
        subject=payload.subject.strip(),
        description=payload.description.strip(),
        category=triage_result["category"],
        priority=triage_result["priority"],
        assigned_team=triage_result["assigned_team"],
        status="Open",
        confidence=triage_result["confidence"],
        explanation=triage_result["explanation"],
        sentiment=sentiment,
        ai_summary=ai_summary,
        created_at=now_str,
        updated_at=now_str
    )

    db.add(ticket)
    db.commit()
    db.refresh(ticket)

    ticket_dict = {
        "id": ticket.id,
        "reference": ticket.reference,
        "ticket_reference": ticket.reference,
        "booking_ref": ticket.booking_ref,
        "booking_reference": ticket.booking_ref,
        "customer_name": ticket.customer_name,
        "customer_email": ticket.customer_email,
        "subject": ticket.subject,
        "description": ticket.description,
        "category": ticket.category,
        "priority": ticket.priority,
        "assigned_team": ticket.assigned_team,
        "status": ticket.status,
        "confidence": ticket.confidence,
        "confidence_score": ticket.confidence,
        "explanation": ticket.explanation,
        "triage_reason": ticket.explanation,
        "matched_keywords": triage_result.get("matched_keywords", ""),
        "sentiment": ticket.sentiment,
        "ai_summary": ticket.ai_summary,
        "created_at": ticket.created_at,
        "updated_at": ticket.updated_at
    }

    return {
        "message": "Ticket triaged and routed successfully.",
        "ticket": ticket_dict,
        **ticket_dict
    }


@app.get("/api/tickets")
def get_tickets(status: Optional[str] = Query(None), db: Session = Depends(get_db)):
    q = db.query(SupportTicket)
    if status and status.lower() != "all":
        q = q.filter(SupportTicket.status.ilike(status))

    tickets = q.order_by(SupportTicket.created_at.desc()).all()
    result = []
    for t in tickets:
        result.append({
            "id": t.id,
            "reference": t.reference,
            "ticket_reference": t.reference,
            "booking_ref": t.booking_ref,
            "booking_reference": t.booking_ref,
            "customer_name": t.customer_name,
            "customer_email": t.customer_email,
            "subject": t.subject,
            "description": t.description,
            "category": t.category,
            "priority": t.priority,
            "assigned_team": t.assigned_team,
            "status": t.status,
            "confidence": t.confidence,
            "confidence_score": t.confidence,
            "explanation": t.explanation,
            "triage_reason": t.explanation,
            "sentiment": t.sentiment,
            "ai_summary": t.ai_summary,
            "created_at": t.created_at,
            "updated_at": t.updated_at
        })
    return result


@app.get("/api/tickets/stats")
def get_ticket_stats(db: Session = Depends(get_db)):
    tickets = db.query(SupportTicket).all()
    total = len(tickets)

    by_status = {"open": 0, "in progress": 0, "resolved": 0}
    by_category = {}
    by_sentiment = {"positive": 0, "neutral": 0, "negative": 0}

    for t in tickets:
        st_key = (t.status or "").lower()
        by_status[st_key] = by_status.get(st_key, 0) + 1

        cat_key = (t.category or "").lower()
        by_category[cat_key] = by_category.get(cat_key, 0) + 1

        sent_key = (t.sentiment or "Neutral").lower()
        by_sentiment[sent_key] = by_sentiment.get(sent_key, 0) + 1

    return {
        "total": total,
        "by_status": by_status,
        "by_category": by_category,
        "by_sentiment": by_sentiment
    }


@app.patch("/api/tickets/{ticket_id}")
def update_ticket_status(ticket_id: str, payload: TicketStatusUpdate, db: Session = Depends(get_db)):
    valid = ["Open", "In Progress", "Resolved"]
    matched = next((s for s in valid if s.lower() == payload.status.lower()), None)
    if not matched:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of: {valid}")

    ticket = (
        db.query(SupportTicket)
        .filter((SupportTicket.id == ticket_id) | (SupportTicket.reference == ticket_id))
        .first()
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found.")

    ticket.status = matched
    ticket.updated_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    db.commit()
    db.refresh(ticket)

    return {
        "id": ticket.id,
        "reference": ticket.reference,
        "ticket_reference": ticket.reference,
        "status": ticket.status,
        "updated_at": ticket.updated_at,
        "triage_reason": ticket.explanation,
        "confidence_score": ticket.confidence,
        "sentiment": ticket.sentiment,
        "ai_summary": ticket.ai_summary
    }


if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 5000))
    print(f"[FASTAPI] Starting SmartTheater FastAPI Server on http://127.0.0.1:{port}")
    uvicorn.run("main:app", host="127.0.0.1", port=port, reload=False)
