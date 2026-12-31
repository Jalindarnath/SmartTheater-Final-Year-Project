"""
Idempotent database seed script.

Creates/updates demo data for SmartTheater:
- 4 SRS users: 1 admin, 1 support_staff, 2 customers (bcrypt cost 12)
- 4 Marvel movies (Avengers: Endgame, Spider-Man: No Way Home, Doctor Strange in the Multiverse of Madness, Guardians of the Galaxy Vol. 3) + MovieEmbeddings
- 2 theaters, 4 screens, physical Seat grids
- Shows scheduled RELATIVE TO NOW across the next 7 days for ALL 4 movies
- ShowSeat rows for every show and screen seat
- Sample DiscountCodes, confirmed Booking + Payment, and SupportTickets + audit logs

Run from backend/ directory:
    python -m app.db.seed
"""

import hashlib
import math
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from app.core.config import settings
from app.core.security import hash_password
from app.db.base import Base  # noqa: F401
from app.db.session import SessionLocal, engine
from app.models.booking import (
    Booking,
    BookingItem,
    BookingStatus,
    DiscountCode,
    Payment,
    PaymentStatus,
)
from app.models.movie import MOVIE_EMBEDDING_DIM, Movie, MovieEmbedding
from app.models.support_ticket import (
    PredictionLog,
    RuleDecisionLog,
    SupportTicket,
    TicketActivity,
    TicketCategory,
    TicketPriority,
    TicketSentiment,
    TicketStatus,
    TicketTransition,
)
from app.models.theater import (
    Screen,
    Seat,
    SeatType,
    Show,
    ShowSeat,
    ShowSeatStatus,
    Theater,
)
from app.models.user import User, UserRole


def _deterministic_embedding(seed_text: str, dim: int = MOVIE_EMBEDDING_DIM) -> list[float]:
    """Generate a deterministic unit-normalized vector for movie embedding seed data."""
    digest = hashlib.sha256(seed_text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(dim)]
    norm = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [round(v / norm, 6) for v in raw]


def _get_or_create_user(
    db,
    *,
    full_name: str,
    email: str,
    mobile: str,
    password: str,
    role: UserRole,
    theater_id: str | None = None,
) -> User:
    user = db.query(User).filter(User.email == email).first()
    if user:
        if theater_id and not user.theater_id:
            user.theater_id = theater_id
            db.flush()
        return user
    user = User(
        id=str(uuid.uuid4()),
        full_name=full_name,
        email=email,
        mobile=mobile,
        hashed_password=hash_password(password),
        role=role,
        theater_id=theater_id,
        is_active=True,
    )
    db.add(user)
    db.flush()
    return user


def _get_or_create_movie(db, data: dict) -> Movie:
    movie = db.query(Movie).filter(Movie.title == data["title"]).first()
    if not movie:
        movie = Movie(id=str(uuid.uuid4()), **data)
        db.add(movie)
        db.flush()

    existing_emb = db.query(MovieEmbedding).filter(MovieEmbedding.movie_id == movie.id).first()
    if not existing_emb:
        db.add(MovieEmbedding(
            id=str(uuid.uuid4()),
            movie_id=movie.id,
            embedding=_deterministic_embedding(f"{movie.title}:{movie.genre}:{movie.description}"),
            model_name="all-MiniLM-L6-v2",
        ))
        db.flush()
    return movie


def _get_or_create_theater(db, *, name: str, location: str, distance_km: float, city: str = "Nashik") -> Theater:
    theater = db.query(Theater).filter(Theater.name == name).first()
    if theater:
        if not getattr(theater, "city", None):
            theater.city = city
        return theater
    theater = Theater(
        id=str(uuid.uuid4()),
        name=name,
        location=location,
        city=city,
        distance_km=distance_km,
        is_active=True,
    )
    db.add(theater)
    db.flush()
    return theater


def _get_or_create_screen(
    db, *, theater_id: str, screen_number: int, screen_format: str, total_rows: int, total_cols: int
) -> Screen:
    screen = (
        db.query(Screen)
        .filter(Screen.theater_id == theater_id, Screen.screen_number == screen_number)
        .first()
    )
    if screen:
        return screen
    screen = Screen(
        id=str(uuid.uuid4()),
        theater_id=theater_id,
        screen_number=screen_number,
        screen_format=screen_format,
        total_rows=total_rows,
        total_cols=total_cols,
    )
    db.add(screen)
    db.flush()
    return screen


def _ensure_screen_seats(db, screen: Screen, rows: list[str], cols: int) -> list[Seat]:
    existing = db.query(Seat).filter(Seat.screen_id == screen.id).all()
    by_pos = {(s.row_label, s.col_number): s for s in existing}
    seats = list(existing)

    for row in rows:
        for col in range(1, cols + 1):
            if (row, col) in by_pos:
                continue
            seat_type = SeatType.premium if row in ("F", "G", "H", "J", "K") else SeatType.standard
            seat = Seat(
                id=str(uuid.uuid4()),
                screen_id=screen.id,
                row_label=row,
                col_number=col,
                seat_label=f"{row}{col}",
                seat_type=seat_type,
                is_accessible=(row == "A" and col in (1, cols)),
            )
            db.add(seat)
            seats.append(seat)
    db.flush()
    return seats


def _ensure_show_with_seats(
    db,
    *,
    movie: Movie,
    screen: Screen,
    show_dt: datetime,
    standard_price: float,
    premium_price: float,
    screen_seats: list[Seat],
) -> Show:
    show = (
        db.query(Show)
        .filter(
            Show.movie_id == movie.id,
            Show.screen_id == screen.id,
            Show.show_datetime == show_dt,
        )
        .first()
    )
    if not show:
        show = Show(
            id=str(uuid.uuid4()),
            movie_id=movie.id,
            screen_id=screen.id,
            show_datetime=show_dt,
            standard_price=standard_price,
            premium_price=premium_price,
            convenience_fee=40.0,
            gst_rate=0.18,
            cancellation_cutoff_hours=2,
            language=movie.language,
            is_active=True,
        )
        db.add(show)
        db.flush()

    existing_seat_ids = {
        row[0]
        for row in db.query(ShowSeat.seat_id).filter(ShowSeat.show_id == show.id).all()
    }
    for seat in screen_seats:
        if seat.id in existing_seat_ids:
            continue
        price = premium_price if seat.seat_type == SeatType.premium else standard_price
        db.add(ShowSeat(
            id=str(uuid.uuid4()),
            show_id=show.id,
            seat_id=seat.id,
            status=ShowSeatStatus.available,
            price=price,
        ))
    db.flush()
    return show


def _upcoming_slots_for_next_7_days(now: datetime, hours_minutes: list[tuple[int, int]]) -> list[datetime]:
    """Generate deterministic show datetimes strictly inside (now, now + 7 days]."""
    today_midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    horizon = now + timedelta(days=7)
    slots: list[datetime] = []

    for day_offset in range(0, 8):
        day = today_midnight + timedelta(days=day_offset)
        for hour, minute in hours_minutes:
            candidate = day + timedelta(hours=hour, minutes=minute)
            if now < candidate <= horizon:
                slots.append(candidate)

    # Guarantee at least one slot on day 0/1 even if run late at night
    if not any(s < today_midnight + timedelta(days=1) for s in slots):
        fallback = (now + timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
        if fallback <= horizon and fallback not in slots:
            slots.insert(0, fallback)

    return sorted(slots)


def seed(db_session=None):
    """Run idempotent seed against the configured DB (or supplied test session)."""
    if (
        settings.ENV.lower() == "production"
        and not settings.ALLOW_PRODUCTION_SEED
        and not settings.TESTING
    ):
        raise RuntimeError("Demo seed script is disabled in production (set ALLOW_PRODUCTION_SEED=true only if intentional).")

    owns_session = db_session is None
    if owns_session:
        if settings.TESTING:
            Base.metadata.create_all(bind=engine)
        db = SessionLocal()
    else:
        db = db_session

    try:
        now = datetime.now(timezone.utc)

        # ── 1. SRS Users (1 admin, 1 support_staff, 2 customers) ──
        admin = _get_or_create_user(
            db,
            full_name="Prajakta Deshmukh",
            email="prajakta.deshmukh@smarttheater.in",
            mobile="+917654321098",
            password="Admin@1234",
            role=UserRole.admin,
        )
        support_staff = _get_or_create_user(
            db,
            full_name="Sayali Kulkarni",
            email="sayali.kulkarni@smarttheater.in",
            mobile="+918765432109",
            password="Staff@1234",
            role=UserRole.support_staff,
        )
        customer_1 = _get_or_create_user(
            db,
            full_name="Siddharth Joshi",
            email="siddharth.joshi@gmail.com",
            mobile="+919876543210",
            password="Demo@1234",
            role=UserRole.customer,
        )
        customer_2 = _get_or_create_user(
            db,
            full_name="Rutuja Patil",
            email="rutuja.patil@gmail.com",
            mobile="+919876501234",
            password="Demo@1234",
            role=UserRole.customer,
        )

        # ── 2. Movies + MovieEmbeddings ───────────────────────────
        movie_specs = [
            {
                "title": "Avengers: Endgame",
                "description": (
                    "After the devastating events of Infinity War, the remaining Avengers assemble "
                    "once more to reverse Thanos's actions and restore balance to the universe."
                ),
                "genre": "Sci-fi, Action, Adventure",
                "language": "English",
                "duration_minutes": 181,
                "rating": 9.2,
                "rating_count": 4800,
                "certification": "U/A 13+",
                "director": "Anthony Russo, Joe Russo",
                "cast": "Robert Downey Jr., Chris Evans, Scarlett Johansson",
                "format": "IMAX 2D",
                "poster_url": "/images/avengers_endgame.jpg",
                "is_active": True,
                "critics_choice": True,
            },
            {
                "title": "Spider-Man: No Way Home",
                "description": (
                    "With Spider-Man's identity revealed, Peter Parker asks Doctor Strange for help. "
                    "When a spell goes wrong, dangerous foes from other worlds start to appear."
                ),
                "genre": "Action, Adventure, Sci-fi",
                "language": "Hindi",
                "duration_minutes": 148,
                "rating": 8.8,
                "rating_count": 3600,
                "certification": "U/A 13+",
                "director": "Jon Watts",
                "cast": "Tom Holland, Zendaya, Benedict Cumberbatch",
                "format": "Dolby Atmos",
                "poster_url": "/images/spiderman_no_way_home.jpg",
                "is_active": True,
                "critics_choice": False,
            },
            {
                "title": "Doctor Strange in the Multiverse of Madness",
                "description": (
                    "Doctor Strange traverses the mind-bending and dangerous alternate realities "
                    "of the Multiverse to confront a mysterious new adversary."
                ),
                "genre": "Adventure, Sci-fi, Action",
                "language": "English",
                "duration_minutes": 126,
                "rating": 8.4,
                "rating_count": 2900,
                "certification": "U/A 13+",
                "director": "Sam Raimi",
                "cast": "Benedict Cumberbatch, Elizabeth Olsen, Xochitl Gomez",
                "format": "2D",
                "poster_url": "/images/doctor_strange_mom.jpg",
                "is_active": True,
                "critics_choice": False,
            },
            {
                "title": "Guardians of the Galaxy Vol. 3",
                "description": (
                    "Still reeling from the loss of Gamora, Peter Quill rallies his team around him "
                    "on a dangerous mission to save Rocket's life and defend the universe."
                ),
                "genre": "Sci-fi, Adventure, Comedy",
                "language": "English",
                "duration_minutes": 150,
                "rating": 8.9,
                "rating_count": 3100,
                "certification": "U/A 13+",
                "director": "James Gunn",
                "cast": "Chris Pratt, Zoe Saldana, Dave Bautista",
                "format": "2D",
                "poster_url": "/images/guardians_vol_3.jpg",
                "is_active": True,
                "critics_choice": False,
            },
        ]
        movies = {spec["title"]: _get_or_create_movie(db, spec) for spec in movie_specs}

        # ── 3. Theaters, Screens & Physical Seats (Nashik primary) ─
        cinepolis = _get_or_create_theater(
            db,
            name="PVR · City Centre Mall",
            location="Untwadi Road, Nashik",
            city="Nashik",
            distance_km=3.2,
        )
        pvr = _get_or_create_theater(
            db,
            name="INOX · College Road",
            location="College Road, Nashik",
            city="Nashik",
            distance_km=5.8,
        )

        screen03 = _get_or_create_screen(
            db, theater_id=cinepolis.id, screen_number=3,
            screen_format="IMAX 2D", total_rows=10, total_cols=12,
        )
        screen02_cin = _get_or_create_screen(
            db, theater_id=cinepolis.id, screen_number=2,
            screen_format="Dolby Atmos", total_rows=8, total_cols=10,
        )
        screen01_pvr = _get_or_create_screen(
            db, theater_id=pvr.id, screen_number=1,
            screen_format="IMAX 2D", total_rows=10, total_cols=12,
        )
        screen02_pvr = _get_or_create_screen(
            db, theater_id=pvr.id, screen_number=2,
            screen_format="2D", total_rows=8, total_cols=10,
        )

        rows_large = ["A", "B", "C", "D", "E", "F", "G", "H", "J", "K"]
        rows_small = ["A", "B", "C", "D", "E", "F", "G", "H"]
        seats_03 = _ensure_screen_seats(db, screen03, rows_large, 12)
        seats_02_cin = _ensure_screen_seats(db, screen02_cin, rows_small, 10)
        seats_01_pvr = _ensure_screen_seats(db, screen01_pvr, rows_large, 12)
        seats_02_pvr = _ensure_screen_seats(db, screen02_pvr, rows_small, 10)

        # ── 4. Shows across next 7 days for ALL 4 movies ──────────
        # Ensure each movie has upcoming shows across the next 7 days relative to now,
        # only creating if that movie doesn't already have upcoming shows in the 7-day window.
        schedule_plan = [
            (movies["Avengers: Endgame"], screen03, seats_03, 220.0, 320.0, [(10, 45), (19, 30)]),
            (movies["Avengers: Endgame"], screen01_pvr, seats_01_pvr, 220.0, 320.0, [(16, 0)]),
            (movies["Spider-Man: No Way Home"], screen02_cin, seats_02_cin, 180.0, 280.0, [(12, 0), (21, 0)]),
            (movies["Doctor Strange in the Multiverse of Madness"], screen02_pvr, seats_02_pvr, 190.0, 290.0, [(14, 15), (20, 15)]),
            (movies["Guardians of the Galaxy Vol. 3"], screen02_cin, seats_02_cin, 200.0, 300.0, [(15, 30)]),
            (movies["Guardians of the Galaxy Vol. 3"], screen02_pvr, seats_02_pvr, 200.0, 300.0, [(11, 30)]),
        ]

        created_shows_by_movie: dict[str, list[Show]] = {}
        for movie, screen, screen_seats, std_price, prem_price, hm_list in schedule_plan:
            existing_upcoming = (
                db.query(Show)
                .filter(
                    Show.movie_id == movie.id,
                    Show.screen_id == screen.id,
                    Show.show_datetime > now,
                    Show.show_datetime <= now + timedelta(days=7),
                )
                .all()
            )
            if existing_upcoming:
                for sh in existing_upcoming:
                    _ensure_show_with_seats(
                        db, movie=movie, screen=screen, show_dt=sh.show_datetime,
                        standard_price=std_price, premium_price=prem_price, screen_seats=screen_seats,
                    )
                created_shows_by_movie.setdefault(movie.title, []).extend(existing_upcoming)
                continue

            for slot in _upcoming_slots_for_next_7_days(now, hm_list):
                sh = _ensure_show_with_seats(
                    db,
                    movie=movie,
                    screen=screen,
                    show_dt=slot,
                    standard_price=std_price,
                    premium_price=prem_price,
                    screen_seats=screen_seats,
                )
                created_shows_by_movie.setdefault(movie.title, []).append(sh)

        # ── 4b. Pan-India Multi-City Theaters & Realistic Pricing ─
        india_theaters = [
            # Maharashtra
            ("Nashik", "Cinepolis · Nashik Central Mall", "Canada Corner, Nashik", 2.4, "Dolby Atmos", 200.0, 310.0, (13, 15)),
            ("Nashik", "Regalia Cinemas · Gangapur Road", "Gangapur Road, Nashik", 4.7, "2D", 170.0, 260.0, (17, 45)),
            ("Pune", "PVR · Pavillion Mall", "Senapati Bapat Road, Pune", 2.8, "IMAX 2D", 250.0, 380.0, (11, 15)),
            ("Pune", "INOX · Bund Garden", "Bund Garden Road, Pune", 4.6, "Dolby Atmos", 220.0, 340.0, (18, 45)),
            ("Pune", "Cinepolis · Seasons Mall", "Magarpatta City, Hadapsar, Pune", 7.3, "Dolby Atmos", 230.0, 360.0, (14, 0)),
            ("Pune", "City Pride · Kothrud", "Kothrud, Pune", 5.1, "2D", 180.0, 280.0, (20, 15)),
            ("Mumbai", "PVR ICON · Oberoi Mall", "Goregaon East, Mumbai", 6.2, "IMAX 2D", 360.0, 550.0, (12, 30)),
            ("Mumbai", "INOX · Nariman Point", "CR2 Mall, Nariman Point, Mumbai", 8.4, "Dolby Atmos", 320.0, 490.0, (19, 15)),
            ("Mumbai", "Cinepolis · Andheri West", "Fun Republic Mall, Andheri West, Mumbai", 5.5, "Dolby Atmos", 330.0, 510.0, (15, 30)),
            ("Mumbai", "PVR · Lower Parel", "Phoenix Palladium, Lower Parel, Mumbai", 7.0, "IMAX 2D", 390.0, 620.0, (21, 0)),
            ("Thane", "Cinepolis · Viviana Mall", "Eastern Express Hwy, Thane West", 3.2, "IMAX 2D", 280.0, 440.0, (12, 0)),
            ("Thane", "INOX · Korum Mall", "Samata Nagar, Thane West", 4.0, "Dolby Atmos", 240.0, 380.0, (18, 30)),
            ("Navi Mumbai", "Cinepolis · Seawoods Grand Central", "Seawoods, Nerul, Navi Mumbai", 3.8, "IMAX 2D", 270.0, 420.0, (13, 45)),
            ("Navi Mumbai", "INOX · Raghuleela Mall", "Vashi, Navi Mumbai", 5.1, "2D", 220.0, 340.0, (19, 0)),
            ("Nagpur", "Cinepolis · VR Nagpur", "Rambagh, Nagpur", 3.5, "Dolby Atmos", 190.0, 290.0, (15, 0)),
            ("Nagpur", "PVR · Empress Mall", "Empress City, Gandhi Sagar, Nagpur", 2.9, "2D", 170.0, 260.0, (18, 15)),
            ("Nagpur", "INOX · Jaswant Tuli Mall", "Indora Square, Nagpur", 5.4, "Dolby Atmos", 180.0, 270.0, (20, 45)),
            ("Chhatrapati Sambhajinagar", "PVR · Prozone Mall", "API Corner, Chikalthana, Chhatrapati Sambhajinagar", 4.1, "2D", 170.0, 270.0, (16, 30)),
            ("Chhatrapati Sambhajinagar", "INOX · Tapadia Town Centre", "CIDCO, Chhatrapati Sambhajinagar", 3.0, "Dolby Atmos", 180.0, 280.0, (19, 30)),
            ("Kolhapur", "INOX · Reliance Mall", "E Ward, Kolhapur", 2.6, "2D", 160.0, 250.0, (14, 15)),
            ("Kolhapur", "PVR · DYP City Mall", "Kasaba Bawada, Kolhapur", 4.3, "Dolby Atmos", 170.0, 270.0, (19, 0)),
            # West & Central India
            ("Ahmedabad", "PVR · Acropolis Mall", "Thaltej, SG Highway, Ahmedabad", 4.5, "IMAX 2D", 240.0, 370.0, (12, 15)),
            ("Ahmedabad", "Cinepolis · AlphaOne Mall", "Vastrapur, Ahmedabad", 3.9, "Dolby Atmos", 220.0, 340.0, (17, 30)),
            ("Ahmedabad", "INOX · Himalaya Mall", "Drive In Road, Ahmedabad", 5.2, "2D", 190.0, 290.0, (20, 30)),
            ("Surat", "PVR · RahulRaj Mall", "Dumas Road, Piplod, Surat", 4.0, "Dolby Atmos", 210.0, 330.0, (13, 0)),
            ("Surat", "INOX · VR Surat", "Dumas Road, Magdalla, Surat", 5.8, "IMAX 2D", 230.0, 360.0, (19, 15)),
            ("Vadodara", "INOX · Taksh Galaxy Mall", "Waghodia Road, Vadodara", 3.7, "2D", 180.0, 280.0, (14, 45)),
            ("Vadodara", "Cinepolis · Inorbit Mall", "Gorwa Road, Vadodara", 4.9, "Dolby Atmos", 200.0, 310.0, (19, 45)),
            ("Indore", "PVR · Treasure Island Mall", "MG Road, South Tukoganj, Indore", 2.2, "Dolby Atmos", 200.0, 310.0, (13, 30)),
            ("Indore", "INOX · C21 Mall", "AB Road, Vijay Nagar, Indore", 5.1, "2D", 180.0, 280.0, (19, 0)),
            ("Bhopal", "Cinepolis · DB City Mall", "MP Nagar, Bhopal", 3.3, "Dolby Atmos", 190.0, 290.0, (14, 0)),
            ("Bhopal", "PVR · Aura Mall", "Trilanga, Bhopal", 6.1, "2D", 170.0, 260.0, (18, 45)),
            ("Jaipur", "Raj Mandir Cinema", "Bhagwan Das Road, Panch Batti, Jaipur", 2.1, "2D", 160.0, 250.0, (12, 30)),
            ("Jaipur", "PVR · Mall of Jaipur", "Vaishali Nagar, Jaipur", 5.7, "IMAX 2D", 230.0, 360.0, (17, 15)),
            ("Jaipur", "INOX · World Trade Park", "Malviya Nagar, Jaipur", 6.4, "Dolby Atmos", 220.0, 340.0, (20, 15)),
            ("Goa", "INOX · Panjim", "Old GMC Heritage Precinct, Panaji, Goa", 1.8, "Dolby Atmos", 220.0, 350.0, (15, 15)),
            ("Goa", "PVR · Mall De Goa", "Porvorim, Bardez, Goa", 5.2, "2D", 210.0, 330.0, (19, 30)),
            # North India
            ("Delhi NCR", "PVR Director's Cut · Ambience", "Vasant Kunj, New Delhi", 7.1, "IMAX 2D", 310.0, 490.0, (13, 0)),
            ("Delhi NCR", "INOX · Nehru Place", "Nehru Place, New Delhi", 5.4, "Dolby Atmos", 260.0, 410.0, (20, 0)),
            ("Delhi NCR", "PVR · Select Citywalk", "Saket, New Delhi", 6.8, "IMAX 2D", 340.0, 540.0, (15, 0)),
            ("Delhi NCR", "Cinepolis · DLF Avenue", "Saket District Centre, New Delhi", 7.0, "Dolby Atmos", 290.0, 450.0, (18, 30)),
            ("Gurugram", "PVR · Ambience Mall Gurugram", "NH-8, DLF Phase 3, Gurugram", 4.4, "IMAX 2D", 320.0, 510.0, (12, 45)),
            ("Gurugram", "INOX · Ardee Mall", "Sector 52, Gurugram", 5.9, "Dolby Atmos", 270.0, 420.0, (19, 15)),
            ("Noida", "PVR · DLF Mall of India", "Sector 18, Noida", 2.9, "IMAX 2D", 300.0, 470.0, (13, 15)),
            ("Noida", "Cinepolis · Gardens Galleria", "Sector 38A, Noida", 3.6, "Dolby Atmos", 250.0, 390.0, (19, 45)),
            ("Chandigarh", "PVR · Elante Mall", "Industrial Area Phase 1, Chandigarh", 3.8, "IMAX 2D", 250.0, 390.0, (14, 0)),
            ("Chandigarh", "Cinepolis · Jagat Mall", "Sector 17, Chandigarh", 2.1, "Dolby Atmos", 210.0, 330.0, (18, 30)),
            ("Lucknow", "PVR · Phoenix Palassio", "Gomti Nagar Extension, Lucknow", 6.2, "IMAX 2D", 220.0, 350.0, (13, 45)),
            ("Lucknow", "INOX · Lulu Mall Lucknow", "Sushant Golf City, Lucknow", 7.4, "Dolby Atmos", 210.0, 330.0, (19, 0)),
            ("Kanpur", "PVR · Z Square Mall", "MG Road, Civil Lines, Kanpur", 2.4, "Dolby Atmos", 190.0, 290.0, (15, 30)),
            # South India
            ("Bengaluru", "Cinepolis · Nexus Shantiniketan", "Whitefield, Bengaluru", 6.0, "IMAX 2D", 300.0, 460.0, (14, 0)),
            ("Bengaluru", "PVR · Phoenix Marketcity", "Mahadevapura, Bengaluru", 5.2, "Dolby Atmos", 280.0, 430.0, (20, 30)),
            ("Bengaluru", "PVR · Orion Mall", "Rajajinagar, Bengaluru", 4.7, "IMAX 2D", 310.0, 480.0, (11, 30)),
            ("Bengaluru", "INOX · Garuda Mall", "Magrath Road, Ashok Nagar, Bengaluru", 2.9, "Dolby Atmos", 270.0, 420.0, (17, 45)),
            ("Hyderabad", "AMB Cinemas · Gachibowli", "Gachibowli, Hyderabad", 4.9, "Dolby Atmos", 220.0, 350.0, (13, 30)),
            ("Hyderabad", "PVR · Banjara Hills", "Banjara Hills, Hyderabad", 3.9, "2D", 200.0, 310.0, (19, 0)),
            ("Hyderabad", "Prasads Multiplex", "Necklace Road, Hyderabad", 3.1, "IMAX 2D", 210.0, 320.0, (11, 15)),
            ("Hyderabad", "INOX · GVK One Mall", "Road No. 1, Banjara Hills, Hyderabad", 4.3, "Dolby Atmos", 200.0, 310.0, (17, 0)),
            ("Chennai", "SPI Sathyam Cinemas", "Royapettah, Chennai", 3.1, "Dolby Atmos", 160.0, 250.0, (11, 45)),
            ("Chennai", "PVR · Velachery", "Grand Mall, Velachery, Chennai", 6.8, "2D", 150.0, 230.0, (18, 15)),
            ("Chennai", "INOX · Marina Mall", "OMR, Egattur, Chennai", 9.2, "Dolby Atmos", 160.0, 250.0, (20, 30)),
            ("Kochi", "PVR · Lulu Mall Kochi", "Edappally, Kochi", 5.5, "IMAX 2D", 210.0, 340.0, (13, 0)),
            ("Kochi", "Cinepolis · Centre Square Mall", "MG Road, Ernakulam, Kochi", 2.6, "Dolby Atmos", 190.0, 300.0, (19, 15)),
            ("Coimbatore", "PVR · Brookefields Mall", "Brooke Bond Road, Coimbatore", 2.8, "Dolby Atmos", 160.0, 240.0, (14, 30)),
            ("Coimbatore", "INOX · Prozone Mall Coimbatore", "Sathy Road, Coimbatore", 6.1, "2D", 150.0, 230.0, (19, 0)),
            ("Mysuru", "PVR · Forum Centre City", "Nazarbad, Mysuru", 2.7, "Dolby Atmos", 180.0, 280.0, (16, 0)),
            ("Visakhapatnam", "INOX · CMR Central", "Maddilapalem, Visakhapatnam", 3.4, "Dolby Atmos", 160.0, 250.0, (14, 15)),
            ("Visakhapatnam", "Varun Beach INOX", "Beach Road, Visakhapatnam", 2.5, "2D", 170.0, 260.0, (19, 30)),
            # East India
            ("Kolkata", "INOX · South City Mall", "Prince Anwar Shah Road, Kolkata", 4.2, "IMAX 2D", 210.0, 320.0, (14, 30)),
            ("Kolkata", "Cinepolis · Acropolis Mall", "Rajdanga Main Road, Kolkata", 5.5, "Dolby Atmos", 190.0, 290.0, (19, 45)),
            ("Kolkata", "PVR · Mani Square Mall", "EM Bypass, Kankurgachi, Kolkata", 4.8, "Dolby Atmos", 200.0, 310.0, (12, 0)),
            ("Bhubaneswar", "INOX · Esplanade One", "Rasulgarh, Bhubaneswar", 3.9, "Dolby Atmos", 180.0, 280.0, (15, 0)),
            ("Bhubaneswar", "Cinepolis · Symphony Mall", "Rudrapur, Bhubaneswar", 6.5, "2D", 160.0, 250.0, (19, 15)),
            ("Guwahati", "PVR · City Centre Guwahati", "GS Road, Christian Basti, Guwahati", 3.2, "Dolby Atmos", 190.0, 300.0, (14, 30)),
            ("Guwahati", "Cinepolis · Central Mall", "GS Road, Bhangagarh, Guwahati", 4.1, "2D", 170.0, 260.0, (18, 45)),
            ("Patna", "Cinepolis · P&M Mall", "Patliputra Industrial Area, Patna", 4.3, "Dolby Atmos", 180.0, 280.0, (15, 15)),
            ("Patna", "INOX · City Centre Patna", "Buddh Marg, Patna", 2.0, "2D", 160.0, 250.0, (19, 0)),
        ]
        rows_compact = ["A", "B", "C", "D", "E", "F"]
        movie_list = [
            movies["Avengers: Endgame"],
            movies["Spider-Man: No Way Home"],
            movies["Doctor Strange in the Multiverse of Madness"],
            movies["Guardians of the Galaxy Vol. 3"],
        ]
        for city_name, th_name, th_loc, dist, fmt, std_p, prem_p, (hh, mm) in india_theaters:
            th = _get_or_create_theater(
                db, name=th_name, location=th_loc, city=city_name, distance_km=dist
            )
            sc = _get_or_create_screen(
                db, theater_id=th.id, screen_number=1,
                screen_format=fmt, total_rows=6, total_cols=8,
            )
            sc_seats = _ensure_screen_seats(db, sc, rows_compact, 8)
            for idx, mv in enumerate(movie_list):
                existing_mv = (
                    db.query(Show)
                    .filter(
                        Show.movie_id == mv.id,
                        Show.screen_id == sc.id,
                        Show.show_datetime > now,
                    )
                    .first()
                )
                if existing_mv:
                    continue
                # Spread across the next 3 days relative to now (in UTC, avoiding overlap)
                base_hour = (hh + idx * 3) % 24
                day_offset = 1 + (idx // 2)
                slot_dt = (now + timedelta(days=day_offset)).replace(
                    hour=base_hour, minute=mm, second=0, microsecond=0
                )
                _ensure_show_with_seats(
                    db,
                    movie=mv,
                    screen=sc,
                    show_dt=slot_dt,
                    standard_price=std_p,
                    premium_price=prem_p,
                    screen_seats=sc_seats,
                )

        # ── 5. Discount Codes ─────────────────────────────────────
        discount_specs = [
            {
                "code": "SMART50",
                "description": "Flat ₹50 off on movie tickets",
                "discount_amount": 50.0,
                "min_booking_amount": 300.0,
                "valid_from": now - timedelta(days=1),
                "valid_until": now + timedelta(days=30),
                "usage_limit": 500,
            },
            {
                "code": "WELCOME20",
                "description": "20% off up to ₹120 on first booking",
                "discount_percent": 20.0,
                "max_discount": 120.0,
                "min_booking_amount": 200.0,
                "valid_from": now - timedelta(days=1),
                "valid_until": now + timedelta(days=60),
                "usage_limit": 1000,
            },
        ]
        for dspec in discount_specs:
            if not db.query(DiscountCode).filter(DiscountCode.code == dspec["code"]).first():
                db.add(DiscountCode(id=str(uuid.uuid4()), **dspec))

        # ── 6. Demo Confirmed Booking + Payment ───────────────────
        demo_booking_ref = "ST-261016-0842"
        if not db.query(Booking).filter(Booking.reference == demo_booking_ref).first():
            orbit_shows = created_shows_by_movie.get("Avengers: Endgame", [])
            demo_show = orbit_shows[0] if orbit_shows else None
            h7_seat = next((s for s in seats_03 if s.seat_label == "H7"), None)
            h8_seat = next((s for s in seats_03 if s.seat_label == "H8"), None)
            if demo_show and h7_seat and h8_seat:
                booking_id = str(uuid.uuid4())
                db.add(Booking(
                    id=booking_id,
                    reference=demo_booking_ref,
                    user_id=customer_1.id,
                    status=BookingStatus.confirmed,
                    ticket_amount=640.0,
                    convenience_fee=40.0,
                    gst_amount=7.20,
                    discount_amount=0.0,
                    total_amount=687.20,
                    contact_email=customer_1.email,
                    contact_mobile=customer_1.mobile,
                    payment_method="upi",
                    upi_id="siddharth.joshi@okhdfcbank",
                    created_at=now - timedelta(hours=2),
                ))
                db.flush()
                for seat in (h7_seat, h8_seat):
                    db.add(BookingItem(
                        id=str(uuid.uuid4()),
                        booking_id=booking_id,
                        show_id=demo_show.id,
                        seat_id=seat.id,
                        seat_label=seat.seat_label,
                        seat_type="premium",
                        price=320.0,
                    ))
                db.add(Payment(
                    id=str(uuid.uuid4()),
                    booking_id=booking_id,
                    amount=687.20,
                    status=PaymentStatus.success,
                    razorpay_order_id="order_demo2610160842",
                    razorpay_payment_id="pay_demo2610160842",
                    signature_verified=True,
                    is_simulated=True,
                ))
                db.query(ShowSeat).filter(
                    ShowSeat.show_id == demo_show.id,
                    ShowSeat.seat_id.in_([h7_seat.id, h8_seat.id]),
                ).update(
                    {ShowSeat.status: ShowSeatStatus.booked, ShowSeat.booked_by_booking_id: booking_id},
                    synchronize_session=False,
                )

        # ── 7. Demo Support Tickets + Audit Logs ──────────────────
        demo_booking = db.query(Booking).filter(Booking.reference == demo_booking_ref).first()
        ticket_specs = [
            {
                "reference": "ST-1048",
                "customer_id": customer_1.id,
                "customer_name": customer_1.full_name,
                "customer_email": customer_1.email,
                "booking_id": demo_booking.id if demo_booking else None,
                "related_booking_ref": demo_booking_ref,
                "subject": "Duplicate debit",
                "description": "My UPI account was debited ₹687.20 twice, but I only booked two seats. Please check and refund the duplicate payment.",
                "masked_text": "My UPI account was debited ₹687.20 twice, but I only booked two seats. Please check and refund the duplicate payment.",
                "category": TicketCategory.payment,
                "confidence": 0.984,
                "sentiment": TicketSentiment.negative,
                "summary": "Customer reports a duplicate UPI charge of ₹687.20 on one confirmed booking. Verify gateway transaction IDs before refunding the extra debit.",
                "entities": {"amounts": ["₹687.20"], "references": [demo_booking_ref], "channels": ["upi"]},
                "model_version": settings.ML_MODEL_VERSION,
                "priority": TicketPriority.p2_high,
                "sla_due_at": now + timedelta(hours=4),
                "assigned_department": "Finance & Payments",
                "status": TicketStatus.in_progress,
                "assigned_staff_id": support_staff.id,
            },
            {
                "reference": "ST-1047",
                "customer_id": customer_2.id,
                "customer_name": customer_2.full_name,
                "customer_email": customer_2.email,
                "related_booking_ref": None,
                "subject": "Seats not confirmed",
                "description": "Payment succeeded but seats are missing from the confirmation email.",
                "masked_text": "Payment succeeded but seats are missing from the confirmation email.",
                "category": TicketCategory.booking,
                "confidence": 0.962,
                "sentiment": TicketSentiment.negative,
                "summary": "Payment succeeded but seats are missing from the confirmation email.",
                "entities": {"amounts": [], "references": [], "channels": []},
                "model_version": settings.ML_MODEL_VERSION,
                "priority": TicketPriority.p2_high,
                "sla_due_at": now + timedelta(hours=4),
                "assigned_department": "Booking Operations",
                "status": TicketStatus.auto_routed,
            },
            {
                "reference": "ST-1046",
                "customer_id": None,
                "customer_name": "Omkar Shinde",
                "customer_email": "omkar.shinde@gmail.com",
                "related_booking_ref": None,
                "subject": "Wheelchair access",
                "description": "Needs wheelchair access and a companion seat for the evening show.",
                "masked_text": "Needs wheelchair access and a companion seat for the evening show.",
                "category": TicketCategory.seating,
                "confidence": 0.962,
                "sentiment": TicketSentiment.neutral,
                "summary": "Needs wheelchair access and a companion seat for the evening show.",
                "entities": {"amounts": [], "references": [], "channels": []},
                "model_version": settings.ML_MODEL_VERSION,
                "priority": TicketPriority.p3_medium,
                "sla_due_at": now + timedelta(hours=12),
                "assigned_department": "Theater Operations",
                "status": TicketStatus.auto_routed,
                "assigned_staff_id": support_staff.id,
            },
            {
                "reference": "ST-1045",
                "customer_id": None,
                "customer_name": "Snehal Pawar",
                "customer_email": "snehal.pawar@gmail.com",
                "related_booking_ref": None,
                "subject": "Excellent sound quality",
                "description": "I just wanted to say the IMAX sound quality at the last screening was incredible. The staff was also very helpful. Thank you!",
                "masked_text": "I just wanted to say the IMAX sound quality at the last screening was incredible. The staff was also very helpful. Thank you!",
                "category": TicketCategory.booking,
                "confidence": 0.700,
                "sentiment": TicketSentiment.positive,
                "summary": "Customer praises IMAX sound quality and helpful staff at yesterday's screening.",
                "entities": {"amounts": [], "references": [], "channels": ["imax"]},
                "model_version": settings.ML_MODEL_VERSION,
                "priority": TicketPriority.p4_low,
                "sla_due_at": now + timedelta(hours=24),
                "assigned_department": "Customer Experience",
                "status": TicketStatus.resolved,
            },
        ]

        for tspec in ticket_specs:
            if db.query(SupportTicket).filter(SupportTicket.reference == tspec["reference"]).first():
                continue
            tid = str(uuid.uuid4())
            ticket = SupportTicket(id=tid, **tspec)
            db.add(ticket)
            db.flush()
            db.add(TicketTransition(
                id=str(uuid.uuid4()),
                ticket_id=tid,
                from_status=None,
                to_status=TicketStatus.submitted.value,
                actor=tspec["customer_name"] or "Customer",
                at=now - timedelta(hours=5),
                reason="Seeded demo ticket",
            ))
            db.add(TicketTransition(
                id=str(uuid.uuid4()),
                ticket_id=tid,
                from_status=TicketStatus.submitted.value,
                to_status=TicketStatus.auto_routed.value,
                actor="system",
                at=now - timedelta(hours=5),
                reason="Seeded ML classification & auto-routing",
            ))
            if tspec["status"] != TicketStatus.auto_routed:
                db.add(TicketTransition(
                    id=str(uuid.uuid4()),
                    ticket_id=tid,
                    from_status=TicketStatus.auto_routed.value,
                    to_status=tspec["status"].value,
                    actor=support_staff.full_name,
                    actor_id=support_staff.id,
                    at=now - timedelta(hours=3),
                    reason="Seeded status update",
                ))
            db.add(TicketActivity(
                id=str(uuid.uuid4()),
                ticket_id=tid,
                actor_name="System",
                action="ticket_created",
                new_value=tspec["reference"],
                note=f"Seeded ticket. ML category: {tspec['category'].value}.",
            ))
            db.add(PredictionLog(
                id=str(uuid.uuid4()),
                ticket_id=tid,
                model_version=tspec["model_version"],
                predicted_category=tspec["category"].value,
                confidence=tspec["confidence"],
                all_scores={tspec["category"].value: tspec["confidence"]},
                masked_text=tspec["masked_text"],
                created_at=now - timedelta(hours=5),
            ))
            db.add(RuleDecisionLog(
                id=str(uuid.uuid4()),
                ticket_id=tid,
                category=tspec["category"].value,
                priority=tspec["priority"].value,
                department=tspec["assigned_department"],
                matched_rules=[f"seed:{tspec['category'].value}"],
                sla_hours=1 if tspec["priority"] == TicketPriority.p2_high else 4,
                created_at=now - timedelta(hours=5),
            ))

        # Enrich primary Nashik theater with branded storefront profile + demo theater-owner/staff accounts
        pvr_nashik = (
            db.query(Theater)
            .filter(Theater.city == "Nashik")
            .order_by(Theater.distance_km.asc().nullslast(), Theater.name.asc())
            .first()
        )
        if pvr_nashik:
            pvr_nashik.slug = "pvr-city-centre-nashik"
            pvr_nashik.description = (
                pvr_nashik.description
                or "Flagship multiplex in Nashik offering IMAX, Dolby Atmos, recliner lounges, and direct online ticket booking with zero middlemen."
            )
            pvr_nashik.contact_phone = pvr_nashik.contact_phone or "+91 253 231 4500"
            pvr_nashik.contact_email = pvr_nashik.contact_email or "care@pvrcitycentrenashik.in"
            pvr_nashik.website_url = pvr_nashik.website_url or "http://localhost:5173/theater/pvr-city-centre-nashik"
            pvr_nashik.facilities = pvr_nashik.facilities or [
                "Dolby Atmos",
                "Recliner Lounge",
                "Parking",
                "Food Court",
                "Wheelchair Access",
                "Online QR Entry",
            ]
            pvr_nashik.operating_hours = pvr_nashik.operating_hours or "09:00 AM – 11:45 PM"
            pvr_nashik.brand_color = pvr_nashik.brand_color or "#00d4ff"
            pvr_nashik.status = "Active"
            db.flush()

            theater_owner = _get_or_create_user(
                db,
                full_name="Omkar Deshpande",
                email="owner.pvr@smarttheater.in",
                mobile="+919822011223",
                password="Owner@1234",
                role=UserRole.theater_admin,
                theater_id=pvr_nashik.id,
            )
            counter_staff = _get_or_create_user(
                db,
                full_name="Pratiksha Jadhav",
                email="counter.pvr@smarttheater.in",
                mobile="+919822011224",
                password="Staff@1234",
                role=UserRole.booking_staff,
                theater_id=pvr_nashik.id,
            )
            validator_staff = _get_or_create_user(
                db,
                full_name="Rohan Shinde",
                email="validator.pvr@smarttheater.in",
                mobile="+919822011225",
                password="Staff@1234",
                role=UserRole.ticket_validator,
                theater_id=pvr_nashik.id,
            )
        else:
            theater_owner = counter_staff = validator_staff = None

        # Seed a second independent Nashik theater owner for ABC vs PQR isolation demos
        second_nashik = (
            db.query(Theater)
            .filter(Theater.city == "Nashik", Theater.id != (pvr_nashik.id if pvr_nashik else ""))
            .order_by(Theater.distance_km.asc().nullslast(), Theater.name.asc())
            .first()
        )
        second_owner = None
        if second_nashik:
            second_nashik.brand_color = second_nashik.brand_color or "#f59e0b"
            second_nashik.operating_hours = second_nashik.operating_hours or "10:00 AM – 11:30 PM"
            second_nashik.facilities = second_nashik.facilities or ["Dolby Digital", "Parking", "Snacks Counter", "Online QR Entry"]
            second_nashik.status = "Active"
            db.flush()
            second_owner = _get_or_create_user(
                db,
                full_name="Atharva Kulkarni",
                email="owner.inox@smarttheater.in",
                mobile="+919822011226",
                password="Owner@1234",
                role=UserRole.theater_admin,
                theater_id=second_nashik.id,
            )

        db.commit()
        if owns_session:
            print("[OK] Idempotent seed complete!")
            print(f"  Super Admin:      {admin.email} / Admin@1234 ({admin.role.value})")
            print(f"  Support Staff:    {support_staff.email} / Staff@1234 ({support_staff.role.value})")
            if theater_owner:
                print(f"  Theater A Admin:  {theater_owner.email} / Owner@1234 ({theater_owner.role.value}) [{pvr_nashik.name}]")
                print(f"  Booking Staff:    {counter_staff.email} / Staff@1234 ({counter_staff.role.value})")
                print(f"  Ticket Validator: {validator_staff.email} / Staff@1234 ({validator_staff.role.value})")
            if second_owner:
                print(f"  Theater B Admin:  {second_owner.email} / Owner@1234 ({second_owner.role.value}) [{second_nashik.name}]")
            print(f"  Customer 1:       {customer_1.email} / Demo@1234 ({customer_1.role.value})")
            print(f"  Customer 2:       {customer_2.email} / Demo@1234 ({customer_2.role.value})")
    except Exception:
        db.rollback()
        raise
    finally:
        if owns_session:
            db.close()


if __name__ == "__main__":
    seed()
