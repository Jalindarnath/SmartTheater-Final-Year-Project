"""
Database seeder for sample Movies, Shows, Seats, and Support Tickets.
Idempotent — only seeds if the movies table is empty.
"""

from sqlalchemy.orm import Session
from models import Movie, Show, Seat, SupportTicket

def seed_database(db: Session):
    # Check if already seeded
    if db.query(Movie).first():
        return

    print("[SEED] Initializing sample Movies, Shows, Seats, and Tickets...")

    movies = [
        Movie(
            id="movie-the-last-orbit",
            title="The Last Orbit",
            genre="Sci-fi",
            language="English",
            certification="U/A 16+",
            duration_minutes=142,
            rating=9.1,
            tag="Blockbuster",
            poster_url="/images/last_orbit.jpg",
            description="In 2184, humanity's final deep-space orbital station drifts off course near Saturn's rings."
        ),
        Movie(
            id="movie-velocity",
            title="Velocity 9",
            genre="Action",
            language="English",
            certification="A",
            duration_minutes=118,
            rating=8.4,
            tag="Trending #1",
            poster_url="/images/velocity.jpg",
            description="A covert pursuit through neon-lit mountain passes tests loyalty, speed and survival."
        ),
        Movie(
            id="movie-midnight-in-kyoto",
            title="Midnight in Kyoto",
            genre="Drama",
            language="Japanese",
            certification="U/A 13+",
            duration_minutes=98,
            rating=8.6,
            tag="Critics' choice",
            poster_url="/images/midnight_kyoto.jpg",
            description="A rain-soaked chance encounter through the historic alleyways of Kyoto turns into an unforgettable bond."
        ),
        Movie(
            id="movie-the-wild-within",
            title="The Wild Within",
            genre="Adventure",
            language="English",
            certification="U",
            duration_minutes=106,
            rating=8.8,
            tag="Family favorite",
            poster_url="/images/wild_within.jpg",
            description="A breathtaking journey of discovery through untamed Nordic wilderness alongside a faithful wolfhound companion."
        )
    ]

    for m in movies:
        db.add(m)
    db.commit()

    shows = [
        Show(
            id="show-orbit-cinepolis-730",
            movie_id="movie-the-last-orbit",
            theater_name="Cinepolis · Nexus Shantiniketan",
            location="Whitefield · Screen 03",
            screen_name="03 · IMAX",
            show_datetime="Fri, 16 Oct 2026 · 7:30 PM",
            format="IMAX 2D · English",
            standard_price=220.0,
            premium_price=320.0
        ),
        Show(
            id="show-orbit-cinepolis-1045",
            movie_id="movie-the-last-orbit",
            theater_name="Cinepolis · Nexus Shantiniketan",
            location="Whitefield · Screen 03",
            screen_name="03 · IMAX",
            show_datetime="Fri, 16 Oct 2026 · 10:45 AM",
            format="IMAX 2D · English",
            standard_price=220.0,
            premium_price=320.0
        ),
        Show(
            id="show-velocity-pvr-815",
            movie_id="movie-velocity",
            theater_name="PVR Cinemas · Forum Mall",
            location="Koramangala · Screen 01",
            screen_name="01 · 4DX",
            show_datetime="Fri, 16 Oct 2026 · 8:15 PM",
            format="4DX 3D · English",
            standard_price=260.0,
            premium_price=380.0
        ),
        Show(
            id="show-kyoto-inox-600",
            movie_id="movie-midnight-in-kyoto",
            theater_name="INOX · Garuda Mall",
            location="Magrath Road · Screen 02",
            screen_name="02 · INSIGNIA",
            show_datetime="Fri, 16 Oct 2026 · 6:00 PM",
            format="Standard 2D · Japanese (Eng Sub)",
            standard_price=240.0,
            premium_price=340.0
        ),
        Show(
            id="show-wild-cinepolis-430",
            movie_id="movie-the-wild-within",
            theater_name="Cinepolis · Orion Mall",
            location="Rajajinagar · Screen 05",
            screen_name="05 · Dolby Atmos",
            show_datetime="Fri, 16 Oct 2026 · 4:30 PM",
            format="Dolby Atmos 2D · English",
            standard_price=200.0,
            premium_price=300.0
        )
    ]

    for s in shows:
        db.add(s)
    db.commit()

    # Seed Seats for each show (Rows A-F, 8 seats per row = 48 seats)
    prebooked_labels = {"A1", "A2", "B5", "B6", "C3", "C4", "E1", "E2"}

    for s in shows:
        rows = [("A", "standard", s.standard_price),
                ("B", "standard", s.standard_price),
                ("C", "standard", s.standard_price),
                ("D", "standard", s.standard_price),
                ("E", "premium", s.premium_price),
                ("F", "premium", s.premium_price)]

        for r_label, s_type, price in rows:
            for num in range(1, 9):
                label = f"{r_label}{num}"
                seat_id = f"{s.id}-{label}"
                seat = Seat(
                    id=seat_id,
                    show_id=s.id,
                    row_label=r_label,
                    seat_number=num,
                    seat_label=label,
                    seat_type=s_type,
                    price=price,
                    is_booked=(label in prebooked_labels)
                )
                db.add(seat)
    db.commit()

    # Seed initial sample tickets
    sample_tickets = [
        SupportTicket(
            id="ticket-1048",
            reference="ST-1048",
            booking_ref="ST-261021-1042",
            customer_name="Priya Nair",
            customer_email="priya.nair@example.com",
            subject="UPI payment deducted twice during booking",
            description="I was booking 2 tickets for The Last Orbit. The first UPI attempt timed out but Rs 487.20 was debited. The second attempt also debited my account.",
            category="Payment",
            priority="High",
            assigned_team="Billing Team",
            status="In Progress",
            confidence=0.98,
            explanation="Financial transaction impact detected (keywords: payment, upi, deducted). Routed to Billing Team with High priority.",
            sentiment="Negative",
            ai_summary="Customer was debited twice via UPI during ticket checkout and requires a refund.",
            created_at="2026-10-21 08:30:00",
            updated_at="2026-10-21 08:45:00"
        ),
        SupportTicket(
            id="ticket-1047",
            reference="ST-1047",
            booking_ref=None,
            customer_name="Karthik Raj",
            customer_email="karthik.raj@example.com",
            subject="Wheelchair accessibility inquiry for Screen 03",
            description="Does Cinepolis Screen 03 have elevator and wheelchair ramp access for senior citizens?",
            category="General",
            priority="Low",
            assigned_team="Customer Support",
            status="Open",
            confidence=0.89,
            explanation="Customer hospitality or general inquiry detected (keywords: wheelchair, ramp, accessibility). Routed to Customer Support.",
            sentiment="Neutral",
            ai_summary="Inquiry regarding wheelchair ramp and elevator facilities for Screen 03.",
            created_at="2026-10-21 09:15:00",
            updated_at="2026-10-21 09:15:00"
        )
    ]

    for t in sample_tickets:
        db.add(t)
    db.commit()

    print("[SEED] Seeding complete!")
