"""Administrator CRUD routes for movies, theaters, screens, shows, seat blocks, and discount codes."""

from datetime import datetime, timedelta, timezone
import hashlib
import math
import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    assert_theater_access,
    get_scoped_theater_id,
    is_super_admin,
    is_theater_scoped,
    require_admin,
    require_super_admin,
    require_theater_operator,
)
from app.db.session import get_db
from app.models.booking import Booking, BookingItem, DiscountCode
from app.models.movie import MOVIE_EMBEDDING_DIM, Movie, MovieEmbedding
from app.models.theater import Screen, Seat, SeatType, Show, ShowSeat, ShowSeatStatus, Theater
from app.models.user import User
from app.schemas import (
    DiscountCodeCreateRequest,
    DiscountCodeResponse,
    DiscountCodeUpdateRequest,
    MovieCreateRequest,
    MovieResponse,
    MovieUpdateRequest,
    RowSeatTypeUpdateRequest,
    ScreenCreateRequest,
    ScreenResponse,
    ScreenSeatResponse,
    ScreenUpdateRequest,
    SeatResponse,
    SeatUpdateRequest,
    ShowCreateRequest,
    ShowResponse,
    ShowUpdateRequest,
    TheaterCreateRequest,
    TheaterResponse,
    TheaterUpdateRequest,
)
from app.services import embedding_service
from app.services.activity_service import record_activity
from app.services.lifecycle_service import assert_no_blackout
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/admin", tags=["Admin Operations"])


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _fallback_deterministic_vector(text: str, dim: int = MOVIE_EMBEDDING_DIM) -> list[float]:
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(dim)]
    norm = math.sqrt(sum(v * v for v in raw)) or 1.0
    return [round(v / norm, 6) for v in raw]


def _regenerate_movie_embedding(db: Session, movie: Movie) -> None:
    """Regenerate MovieEmbedding using local embedder (with deterministic fallback if offline)."""
    text_blob = f"{movie.title} {movie.genre or ''} {movie.language} {movie.description or ''}"
    model_name = "all-MiniLM-L6-v2"
    try:
        vec = embedding_service.embed_text(text_blob)
    except embedding_service.EmbeddingUnavailableError:
        vec = _fallback_deterministic_vector(text_blob)
        model_name = "deterministic-fallback"

    existing = db.query(MovieEmbedding).filter(MovieEmbedding.movie_id == movie.id).first()
    if existing:
        existing.embedding = vec
        existing.model_name = model_name
    else:
        db.add(MovieEmbedding(
            id=str(uuid.uuid4()),
            movie_id=movie.id,
            embedding=vec,
            model_name=model_name,
        ))


# ── Movies CRUD ───────────────────────────────────────────────────────────────

@router.get("/movies", response_model=List[MovieResponse])
def list_admin_movies(
    response: Response,
    is_active: Optional[bool] = Query(None),
    search: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    current_admin: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    """Super Admin / Theater Owner / Manager: list movies (theater-scoped owners see their own + shared catalog)."""
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    q = db.query(Movie)
    if is_theater_scoped(current_admin) and scoped_tid:
        q = q.filter(or_(Movie.theater_id == scoped_tid, Movie.theater_id.is_(None)))
    elif scoped_tid:
        q = q.filter(Movie.theater_id == scoped_tid)
    if is_active is not None:
        q = q.filter(Movie.is_active == is_active)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Movie.title.ilike(term),
                Movie.genre.ilike(term),
                Movie.language.ilike(term),
                Movie.director.ilike(term),
            )
        )
    return paginate_query(q.order_by(Movie.title.asc()), page=page, page_size=page_size, response=response)


@router.post("/movies", response_model=MovieResponse, status_code=201)
def create_movie(
    payload: MovieCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    data = payload.model_dump()
    if is_theater_scoped(current_admin):
        data["theater_id"] = get_scoped_theater_id(current_admin, data.get("theater_id"))
    movie = Movie(id=str(uuid.uuid4()), **data)
    db.add(movie)
    db.flush()
    _regenerate_movie_embedding(db, movie)
    record_activity(
        db,
        actor=current_admin,
        action="movie.created",
        entity_type="movie",
        entity_id=movie.id,
        summary=f"Added movie '{movie.title}' ({movie.language})",
        details={"title": movie.title, "format": movie.format},
    )
    db.commit()
    db.refresh(movie)
    return movie


@router.patch("/movies/{movie_id}", response_model=MovieResponse)
def update_movie(
    movie_id: str,
    payload: MovieUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    if is_theater_scoped(current_admin) and movie.theater_id is not None:
        assert_theater_access(current_admin, movie.theater_id)
    if is_theater_scoped(current_admin) and movie.theater_id is None:
        raise HTTPException(status_code=403, detail="Only Super Admins can edit global platform movies.")
    updates = payload.model_dump(exclude_unset=True)
    for key, val in updates.items():
        setattr(movie, key, val)
    db.flush()
    _regenerate_movie_embedding(db, movie)
    record_activity(
        db,
        actor=current_admin,
        action="movie.updated",
        entity_type="movie",
        entity_id=movie.id,
        summary=f"Updated movie '{movie.title}'",
        details=updates,
    )
    db.commit()
    db.refresh(movie)
    return movie


@router.delete("/movies/{movie_id}")
def delete_movie(
    movie_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    if is_theater_scoped(current_admin):
        if movie.theater_id is None:
            raise HTTPException(status_code=403, detail="Only Super Admins can deactivate global platform movies.")
        assert_theater_access(current_admin, movie.theater_id)
    has_bookings = (
        db.query(BookingItem.id)
        .join(Show, Show.id == BookingItem.show_id)
        .filter(Show.movie_id == movie_id)
        .first()
    )
    if has_bookings:
        raise HTTPException(
            status_code=409,
            detail="Cannot delete or remove this movie because dependent booking records exist.",
        )
    movie.is_active = False
    record_activity(
        db,
        actor=current_admin,
        action="movie.deactivated",
        entity_type="movie",
        entity_id=movie.id,
        summary=f"Deactivated movie '{movie.title}'",
    )
    db.commit()
    return {"message": "Movie deactivated.", "movie_id": movie_id}


# ── Theaters & Screens CRUD ───────────────────────────────────────────────────

@router.get("/theaters", response_model=List[TheaterResponse])
def list_theaters(current_admin: User = Depends(require_theater_operator), db: Session = Depends(get_db)):
    q = db.query(Theater)
    if is_theater_scoped(current_admin):
        scoped_tid = get_scoped_theater_id(current_admin)
        q = q.filter(Theater.id == scoped_tid)
    return q.order_by(Theater.name).all()


@router.post("/theaters", response_model=TheaterResponse, status_code=201)
def create_theater(
    payload: TheaterCreateRequest,
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    theater = Theater(id=str(uuid.uuid4()), **payload.model_dump(), is_active=True, status="Active")
    db.add(theater)
    db.flush()
    record_activity(
        db,
        actor=current_admin,
        action="theater.created",
        entity_type="theater",
        entity_id=theater.id,
        summary=f"Created theater '{theater.name}' ({theater.location})",
    )
    db.commit()
    db.refresh(theater)
    return theater


@router.patch("/theaters/{theater_id}", response_model=TheaterResponse)
def update_theater(
    theater_id: str,
    payload: TheaterUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    theater = db.query(Theater).filter(Theater.id == theater_id).first()
    if not theater:
        raise HTTPException(status_code=404, detail="Theater not found.")
    assert_theater_access(current_admin, theater.id)
    updates = payload.model_dump(exclude_unset=True)
    for key, val in updates.items():
        setattr(theater, key, val)
    record_activity(
        db,
        actor=current_admin,
        action="theater.updated",
        entity_type="theater",
        entity_id=theater.id,
        summary=f"Updated theater '{theater.name}'",
        details=updates,
    )
    db.commit()
    db.refresh(theater)
    return theater


@router.get("/screens", response_model=List[ScreenResponse])
def list_screens(
    theater_id: Optional[str] = Query(None),
    current_admin: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    q = db.query(Screen).options(joinedload(Screen.theater))
    if scoped_tid:
        q = q.filter(Screen.theater_id == scoped_tid)
    return q.order_by(Screen.screen_number).all()


@router.post("/screens", response_model=ScreenResponse, status_code=201)
def create_screen(
    payload: ScreenCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target_theater_id = get_scoped_theater_id(current_admin, payload.theater_id)
    if not target_theater_id:
        raise HTTPException(status_code=422, detail="theater_id is required.")
    theater = db.query(Theater).filter(Theater.id == target_theater_id).first()
    if not theater:
        raise HTTPException(status_code=404, detail="Theater not found.")
    if db.query(Screen).filter(
        Screen.theater_id == target_theater_id,
        Screen.screen_number == payload.screen_number,
    ).first():
        raise HTTPException(status_code=409, detail="Screen number already exists in this theater.")

    screen = Screen(
        id=str(uuid.uuid4()),
        theater_id=target_theater_id,
        screen_number=payload.screen_number,
        screen_format=payload.screen_format,
        total_rows=payload.total_rows,
        total_cols=payload.total_cols,
    )
    db.add(screen)
    db.flush()

    row_letters = [chr(ord("A") + idx) for idx in range(payload.total_rows)]
    premium_set = {r.upper() for r in payload.premium_rows}
    recliner_set = {r.upper() for r in payload.recliner_rows}
    for row_label in row_letters:
        if row_label in recliner_set:
            stype = SeatType.recliner
        elif row_label in premium_set:
            stype = SeatType.premium
        else:
            stype = SeatType.standard
        for col in range(1, payload.total_cols + 1):
            db.add(Seat(
                id=str(uuid.uuid4()),
                screen_id=screen.id,
                row_label=row_label,
                col_number=col,
                seat_label=f"{row_label}{col}",
                seat_type=stype,
                is_accessible=(row_label == "A" and col in (1, payload.total_cols)),
            ))

    record_activity(
        db,
        actor=current_admin,
        action="screen.created",
        entity_type="screen",
        entity_id=screen.id,
        summary=f"Created Screen {screen.screen_number} ({screen.screen_format}) at {theater.name}",
        details={"rows": payload.total_rows, "cols": payload.total_cols},
    )
    db.commit()
    return db.query(Screen).options(joinedload(Screen.theater)).filter(Screen.id == screen.id).first()


@router.patch("/screens/{screen_id}", response_model=ScreenResponse)
def update_screen(
    screen_id: str,
    payload: ScreenUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    screen = db.query(Screen).filter(Screen.id == screen_id).first()
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found.")
    assert_theater_access(current_admin, screen.theater_id)
    updates = payload.model_dump(exclude_unset=True)
    target_theater = updates.get("theater_id", screen.theater_id)
    target_num = updates.get("screen_number", screen.screen_number)
    dup = (
        db.query(Screen)
        .filter(
            Screen.theater_id == target_theater,
            Screen.screen_number == target_num,
            Screen.id != screen.id,
        )
        .first()
    )
    if dup:
        raise HTTPException(status_code=409, detail=f"Screen {target_num} already exists in this theater.")
    for key, val in updates.items():
        setattr(screen, key, val)
    record_activity(
        db,
        actor=current_admin,
        action="screen.updated",
        entity_type="screen",
        entity_id=screen.id,
        summary=f"Updated Screen {screen.screen_number}",
        details=updates,
    )
    db.commit()
    return db.query(Screen).options(joinedload(Screen.theater)).filter(Screen.id == screen.id).first()


@router.delete("/screens/{screen_id}")
def delete_screen(
    screen_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    screen = db.query(Screen).filter(Screen.id == screen_id).first()
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found.")
    assert_theater_access(current_admin, screen.theater_id)
    if db.query(Show).filter(Show.screen_id == screen_id).first():
        raise HTTPException(status_code=409, detail="Cannot delete screen with scheduled or historical shows.")
    db.query(Seat).filter(Seat.screen_id == screen_id).delete(synchronize_session=False)
    record_activity(
        db,
        actor=current_admin,
        action="screen.deleted",
        entity_type="screen",
        entity_id=screen_id,
        summary=f"Deleted Screen {screen.screen_number}",
    )
    db.delete(screen)
    db.commit()
    return {"message": "Screen deleted.", "screen_id": screen_id}


@router.get("/screens/{screen_id}/seats", response_model=List[ScreenSeatResponse])
def list_screen_seats(
    screen_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: list physical seat layout for a screen."""
    screen = db.query(Screen).filter(Screen.id == screen_id).first()
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found.")
    assert_theater_access(current_admin, screen.theater_id)
    seats = (
        db.query(Seat)
        .filter(Seat.screen_id == screen_id)
        .order_by(Seat.row_label.asc(), Seat.col_number.asc())
        .all()
    )
    return [
        ScreenSeatResponse(
            id=s.id,
            screen_id=s.screen_id,
            row_label=s.row_label,
            col_number=s.col_number,
            seat_label=s.seat_label,
            seat_type=s.seat_type.value if hasattr(s.seat_type, "value") else str(s.seat_type),
            is_accessible=bool(s.is_accessible),
        )
        for s in seats
    ]


@router.patch("/screens/{screen_id}/seats/{seat_id}", response_model=ScreenSeatResponse)
def update_screen_seat(
    screen_id: str,
    seat_id: str,
    payload: SeatUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: update physical seat type or wheelchair accessibility."""
    seat = db.query(Seat).options(joinedload(Seat.screen)).filter(Seat.screen_id == screen_id, Seat.id == seat_id).first()
    if not seat:
        raise HTTPException(status_code=404, detail="Seat not found.")
    assert_theater_access(current_admin, seat.screen.theater_id if seat.screen else None)
    changes = {}
    if payload.seat_type is not None:
        seat.seat_type = SeatType(payload.seat_type)
        changes["seat_type"] = payload.seat_type
    if payload.is_accessible is not None:
        seat.is_accessible = payload.is_accessible
        changes["is_accessible"] = payload.is_accessible
    record_activity(
        db,
        actor=current_admin,
        action="seat.updated",
        entity_type="seat",
        entity_id=seat.id,
        summary=f"Updated physical seat {seat.seat_label}",
        details=changes,
    )
    db.commit()
    db.refresh(seat)
    return ScreenSeatResponse(
        id=seat.id,
        screen_id=seat.screen_id,
        row_label=seat.row_label,
        col_number=seat.col_number,
        seat_label=seat.seat_label,
        seat_type=seat.seat_type.value if hasattr(seat.seat_type, "value") else str(seat.seat_type),
        is_accessible=bool(seat.is_accessible),
    )


@router.patch("/screens/{screen_id}/row-type", response_model=List[ScreenSeatResponse])
def update_screen_row_seat_type(
    screen_id: str,
    payload: RowSeatTypeUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: bulk update all seats in a row to a target seat_type."""
    screen = db.query(Screen).filter(Screen.id == screen_id).first()
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found.")
    assert_theater_access(current_admin, screen.theater_id)
    row_upper = payload.row_label.strip().upper()
    seats = (
        db.query(Seat)
        .filter(Seat.screen_id == screen_id, Seat.row_label == row_upper)
        .order_by(Seat.col_number.asc())
        .all()
    )
    if not seats:
        raise HTTPException(status_code=404, detail=f"No seats found for row '{row_upper}'.")
    target_type = SeatType(payload.seat_type)
    for s in seats:
        s.seat_type = target_type
    record_activity(
        db,
        actor=current_admin,
        action="seat.row_updated",
        entity_type="screen",
        entity_id=screen_id,
        summary=f"Set row {row_upper} on screen {screen_id} to {payload.seat_type}",
        details={"row_label": row_upper, "seat_type": payload.seat_type},
    )
    db.commit()
    return [
        ScreenSeatResponse(
            id=s.id,
            screen_id=s.screen_id,
            row_label=s.row_label,
            col_number=s.col_number,
            seat_label=s.seat_label,
            seat_type=s.seat_type.value if hasattr(s.seat_type, "value") else str(s.seat_type),
            is_accessible=bool(s.is_accessible),
        )
        for s in seats
    ]


# ── Shows CRUD & Overlap Check ────────────────────────────────────────────────

def _assert_no_show_overlap(
    db: Session,
    *,
    screen_id: str,
    start_dt: datetime,
    duration_minutes: int,
    buffer_minutes: int = 15,
    exclude_show_id: str | None = None,
) -> None:
    new_start = _ensure_utc(start_dt)
    new_end = new_start + timedelta(minutes=duration_minutes + max(0, buffer_minutes))

    existing_shows = (
        db.query(Show)
        .options(joinedload(Show.movie))
        .filter(Show.screen_id == screen_id, Show.is_active == True)
        .all()
    )
    for sh in existing_shows:
        if exclude_show_id and sh.id == exclude_show_id:
            continue
        if getattr(sh, "show_status", "Active") == "Cancelled":
            continue
        sh_start = _ensure_utc(sh.show_datetime)
        sh_dur = sh.movie.duration_minutes if sh.movie else 120
        sh_buf = int(getattr(sh, "buffer_minutes", 15) or 0)
        sh_end = sh_start + timedelta(minutes=sh_dur + max(0, sh_buf))
        if new_start < sh_end and new_end > sh_start:
            raise HTTPException(
                status_code=409,
                detail=f"Show overlaps (including cleaning buffer) with existing screening ({sh.id}) on this screen.",
            )


def _serialize_admin_show(sh: Show, available_seats: Optional[int] = None) -> ShowResponse:
    res = ShowResponse.model_validate(sh)
    res.movie_title = sh.movie.title if sh.movie else None
    res.is_active = bool(sh.is_active)
    if available_seats is not None:
        res.available_seats = available_seats
    return res


@router.get("/shows", response_model=List[ShowResponse])
def list_admin_shows(
    response: Response,
    movie_id: Optional[str] = Query(None),
    screen_id: Optional[str] = Query(None),
    city: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    is_active: Optional[bool] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_admin: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    q = (
        db.query(Show)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Theater, Theater.id == Screen.theater_id)
        .options(
            joinedload(Show.movie),
            joinedload(Show.screen).joinedload(Screen.theater),
        )
        .order_by(Show.show_datetime.desc())
    )
    if movie_id:
        q = q.filter(Show.movie_id == movie_id)
    if screen_id:
        q = q.filter(Show.screen_id == screen_id)
    if scoped_tid:
        q = q.filter(Theater.id == scoped_tid)
    if city and city.strip():
        from sqlalchemy import func
        q = q.filter(func.lower(Theater.city) == city.strip().lower())
    if is_active is not None:
        q = q.filter(Show.is_active == is_active)
    shows = paginate_query(q, page=page, page_size=page_size, response=response)
    results = []
    for sh in shows:
        avail = (
            db.query(ShowSeat)
            .filter(ShowSeat.show_id == sh.id, ShowSeat.status == ShowSeatStatus.available)
            .count()
        )
        results.append(_serialize_admin_show(sh, available_seats=avail))
    return results


@router.post("/shows", response_model=ShowResponse, status_code=201)
def create_show(
    payload: ShowCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    movie = db.query(Movie).filter(Movie.id == payload.movie_id, Movie.is_active == True).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    screen = db.query(Screen).filter(Screen.id == payload.screen_id).first()
    if not screen:
        raise HTTPException(status_code=404, detail="Screen not found.")
    assert_theater_access(current_admin, screen.theater_id)

    if _ensure_utc(payload.show_datetime) < datetime.now(timezone.utc):
        raise HTTPException(status_code=422, detail="Show datetime must be in the future.")

    assert_no_blackout(
        db,
        theater_id=screen.theater_id,
        screen_id=screen.id,
        show_datetime=payload.show_datetime,
    )

    _assert_no_show_overlap(
        db,
        screen_id=screen.id,
        start_dt=payload.show_datetime,
        duration_minutes=movie.duration_minutes,
        buffer_minutes=payload.buffer_minutes,
    )

    show = Show(
        id=str(uuid.uuid4()),
        movie_id=movie.id,
        screen_id=screen.id,
        show_datetime=_ensure_utc(payload.show_datetime),
        standard_price=payload.standard_price,
        premium_price=payload.premium_price,
        platinum_price=payload.platinum_price,
        weekend_multiplier=payload.weekend_multiplier,
        convenience_fee=payload.convenience_fee,
        gst_rate=payload.gst_rate,
        cancellation_cutoff_hours=payload.cancellation_cutoff_hours,
        buffer_minutes=payload.buffer_minutes,
        booking_open_at=_ensure_utc(payload.booking_open_at) if payload.booking_open_at else None,
        booking_close_at=_ensure_utc(payload.booking_close_at) if payload.booking_close_at else None,
        show_status=payload.show_status,
        language=payload.language or movie.language,
        is_active=True,
    )
    db.add(show)
    db.flush()

    screen_seats = db.query(Seat).filter(Seat.screen_id == screen.id).all()
    for seat in screen_seats:
        if seat.seat_type == SeatType.recliner:
            price = payload.platinum_price
        elif seat.seat_type == SeatType.premium:
            price = payload.premium_price
        else:
            price = payload.standard_price
        db.add(ShowSeat(
            id=str(uuid.uuid4()),
            show_id=show.id,
            seat_id=seat.id,
            status=ShowSeatStatus.available,
            price=price,
        ))

    record_activity(
        db,
        actor=current_admin,
        action="show.created",
        entity_type="show",
        entity_id=show.id,
        summary=f"Scheduled show for '{movie.title}' on Screen {screen.screen_number}",
        details={"standard_price": payload.standard_price, "premium_price": payload.premium_price},
    )
    db.commit()
    loaded = (
        db.query(Show)
        .options(joinedload(Show.movie), joinedload(Show.screen).joinedload(Screen.theater))
        .filter(Show.id == show.id)
        .first()
    )
    return _serialize_admin_show(loaded, available_seats=len(screen_seats))


@router.patch("/shows/bulk-pricing")
def bulk_update_show_pricing(
    payload: dict,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: apply ticket pricing to all active shows in a city (and optional theater)."""
    from sqlalchemy import func
    city = (payload.get("city") or "").strip()
    theater_id = (payload.get("theater_id") or "").strip() or None
    if is_theater_scoped(current_admin):
        theater_id = get_scoped_theater_id(current_admin, theater_id)
    if not city and not theater_id:
        raise HTTPException(status_code=422, detail="Provide city or theater_id for bulk pricing update.")

    allowed_fields = ("standard_price", "premium_price", "platinum_price", "weekend_multiplier", "convenience_fee", "gst_rate", "cancellation_cutoff_hours")
    updates: dict = {}
    for field in allowed_fields:
        if field in payload and payload[field] is not None and payload[field] != "":
            try:
                val = int(payload[field]) if field == "cancellation_cutoff_hours" else float(payload[field])
            except (TypeError, ValueError) as exc:
                raise HTTPException(status_code=422, detail=f"Invalid numeric value for '{field}'.") from exc
            if field in ("standard_price", "premium_price", "platinum_price") and val <= 0:
                raise HTTPException(status_code=422, detail=f"{field} must be > 0.")
            if field == "weekend_multiplier" and not (0.5 <= val <= 5.0):
                raise HTTPException(status_code=422, detail="weekend_multiplier must be between 0.5 and 5.0.")
            if field == "gst_rate" and not (0 <= val <= 1):
                raise HTTPException(status_code=422, detail="gst_rate must be between 0 and 1.")
            if field in ("convenience_fee", "cancellation_cutoff_hours") and val < 0:
                raise HTTPException(status_code=422, detail=f"{field} must be >= 0.")
            updates[field] = val

    if not updates:
        raise HTTPException(status_code=422, detail="Provide at least one pricing field to update.")

    q = (
        db.query(Show)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Theater, Theater.id == Screen.theater_id)
        .filter(Show.is_active == True)
    )
    if city:
        q = q.filter(func.lower(Theater.city) == city.lower())
    if theater_id:
        q = q.filter(Theater.id == theater_id)

    matching_shows = q.all()
    if not matching_shows:
        raise HTTPException(status_code=404, detail="No active shows found matching the selected city/theater.")

    show_ids = []
    for sh in matching_shows:
        for k, v in updates.items():
            setattr(sh, k, v)
        show_ids.append(sh.id)

    # Sync unbooked ShowSeat prices for updated shows
    if any(k in updates for k in ("standard_price", "premium_price", "platinum_price")):
        unbooked_seats = (
            db.query(ShowSeat)
            .options(joinedload(ShowSeat.seat))
            .filter(
                ShowSeat.show_id.in_(show_ids),
                ShowSeat.status == ShowSeatStatus.available,
            )
            .all()
        )
        for ss in unbooked_seats:
            stype = ss.seat.seat_type if ss.seat else SeatType.standard
            if stype == SeatType.recliner:
                if "platinum_price" in updates:
                    ss.price = updates["platinum_price"]
            elif stype == SeatType.premium:
                if "premium_price" in updates:
                    ss.price = updates["premium_price"]
            elif "standard_price" in updates:
                ss.price = updates["standard_price"]

    record_activity(
        db,
        actor=current_admin,
        action="show.bulk_pricing_updated",
        entity_type="show",
        entity_id=theater_id or city,
        summary=f"Bulk-updated pricing for {len(show_ids)} active shows in {city or theater_id}",
        details={"city": city or None, "theater_id": theater_id, "shows_updated": len(show_ids), **updates},
    )
    db.commit()
    return {"shows_updated": len(show_ids), "city": city or None, "theater_id": theater_id, "updates": updates}


@router.patch("/shows/{show_id}", response_model=ShowResponse)
def update_show(
    show_id: str,
    payload: ShowUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    show = (
        db.query(Show)
        .options(joinedload(Show.movie), joinedload(Show.screen))
        .filter(Show.id == show_id)
        .first()
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")
    assert_theater_access(current_admin, show.screen.theater_id if show.screen else None)

    reactivating = (payload.is_active is True and not show.is_active)
    if payload.show_datetime is not None or reactivating:
        check_dt = payload.show_datetime if payload.show_datetime is not None else show.show_datetime
        assert_no_blackout(
            db,
            theater_id=show.screen.theater_id if show.screen else "",
            screen_id=show.screen_id,
            show_datetime=check_dt,
        )
        _assert_no_show_overlap(
            db,
            screen_id=show.screen_id,
            start_dt=check_dt,
            duration_minutes=show.movie.duration_minutes if show.movie else 120,
            buffer_minutes=payload.buffer_minutes if payload.buffer_minutes is not None else int(getattr(show, "buffer_minutes", 15) or 0),
            exclude_show_id=show.id,
        )
        if payload.show_datetime is not None:
            show.show_datetime = _ensure_utc(payload.show_datetime)

    updates = payload.model_dump(exclude_unset=True, exclude={"show_datetime"})
    for key, val in updates.items():
        if key in ("booking_open_at", "booking_close_at") and val is not None:
            val = _ensure_utc(val)
        setattr(show, key, val)

    # Sync unbooked ShowSeat prices if any seat tier price was updated
    if payload.standard_price is not None or payload.premium_price is not None or payload.platinum_price is not None:
        unbooked = (
            db.query(ShowSeat)
            .options(joinedload(ShowSeat.seat))
            .filter(
                ShowSeat.show_id == show.id,
                ShowSeat.status.in_([ShowSeatStatus.available, ShowSeatStatus.maintenance_blocked]),
            )
            .all()
        )
        for ss in unbooked:
            if ss.seat and ss.seat.seat_type == SeatType.recliner:
                ss.price = show.platinum_price
            elif ss.seat and ss.seat.seat_type == SeatType.premium:
                ss.price = show.premium_price
            else:
                ss.price = show.standard_price

    record_activity(
        db,
        actor=current_admin,
        action="show.updated",
        entity_type="show",
        entity_id=show.id,
        summary=f"Updated show {show.id} ({show.movie.title if show.movie else 'Show'})",
        details=payload.model_dump(exclude_unset=True, mode="json"),
    )
    db.commit()
    loaded = (
        db.query(Show)
        .options(joinedload(Show.movie), joinedload(Show.screen).joinedload(Screen.theater))
        .filter(Show.id == show.id)
        .first()
    )
    return _serialize_admin_show(loaded)


@router.delete("/shows/{show_id}")
def delete_show(
    show_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    show = db.query(Show).options(joinedload(Show.screen)).filter(Show.id == show_id).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")
    assert_theater_access(current_admin, show.screen.theater_id if show.screen else None)
    show.is_active = False
    show.show_status = "Cancelled"
    record_activity(
        db,
        actor=current_admin,
        action="show.deactivated",
        entity_type="show",
        entity_id=show.id,
        summary=f"Deactivated show {show.id}",
    )
    db.commit()
    return {"message": "Show deactivated.", "show_id": show_id}


# ── Show Seat Maintenance Block / Release ─────────────────────────────────────

@router.patch("/shows/{show_id}/seats/{seat_id}/block", response_model=SeatResponse)
def block_show_seat(
    show_id: str,
    seat_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Transition a ShowSeat from Available -> Maintenance_Blocked."""
    ss = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat), joinedload(ShowSeat.show).joinedload(Show.screen))
        .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id == seat_id)
        .first()
    )
    if not ss:
        raise HTTPException(status_code=404, detail="Show seat not found.")
    assert_theater_access(current_admin, ss.show.screen.theater_id if ss.show and ss.show.screen else None)
    if ss.status != ShowSeatStatus.available:
        raise HTTPException(
            status_code=409,
            detail=f"Only Available seats can be blocked (current state: {ss.status.value}).",
        )
    ss.status = ShowSeatStatus.maintenance_blocked
    record_activity(
        db,
        actor=current_admin,
        action="show_seat.blocked",
        entity_type="show_seat",
        entity_id=ss.id,
        summary=f"Blocked seat {ss.seat.seat_label} on show {show_id} for maintenance",
    )
    db.commit()
    db.refresh(ss)
    return SeatResponse(
        id=ss.seat.id,
        seat_label=ss.seat.seat_label,
        row_label=ss.seat.row_label,
        col_number=ss.seat.col_number,
        seat_type=ss.seat.seat_type.value,
        is_accessible=ss.seat.is_accessible,
        status=ss.status.value,
        price=ss.price,
    )


@router.patch("/shows/{show_id}/seats/{seat_id}/release", response_model=SeatResponse)
def release_show_seat(
    show_id: str,
    seat_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Transition a ShowSeat from Maintenance_Blocked -> Available."""
    ss = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat), joinedload(ShowSeat.show).joinedload(Show.screen))
        .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id == seat_id)
        .first()
    )
    if not ss:
        raise HTTPException(status_code=404, detail="Show seat not found.")
    assert_theater_access(current_admin, ss.show.screen.theater_id if ss.show and ss.show.screen else None)
    if ss.status != ShowSeatStatus.maintenance_blocked:
        raise HTTPException(
            status_code=409,
            detail=f"Only Maintenance_Blocked seats can be released (current state: {ss.status.value}).",
        )
    ss.status = ShowSeatStatus.available
    record_activity(
        db,
        actor=current_admin,
        action="show_seat.released",
        entity_type="show_seat",
        entity_id=ss.id,
        summary=f"Released maintenance block on seat {ss.seat.seat_label} (show {show_id})",
    )
    db.commit()
    db.refresh(ss)
    return SeatResponse(
        id=ss.seat.id,
        seat_label=ss.seat.seat_label,
        row_label=ss.seat.row_label,
        col_number=ss.seat.col_number,
        seat_type=ss.seat.seat_type.value,
        is_accessible=ss.seat.is_accessible,
        status=ss.status.value,
        price=ss.price,
    )


# ── Discount Codes CRUD ───────────────────────────────────────────────────────

@router.get("/discount-codes", response_model=List[DiscountCodeResponse])
def list_discount_codes(
    response: Response,
    theater_id: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_admin: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    q = db.query(DiscountCode).order_by(DiscountCode.created_at.desc())
    if is_theater_scoped(current_admin) and scoped_tid:
        q = q.filter(DiscountCode.theater_id == scoped_tid)
    elif scoped_tid:
        q = q.filter(DiscountCode.theater_id == scoped_tid)
    return paginate_query(q, page=page, page_size=page_size, response=response)


@router.post("/discount-codes", response_model=DiscountCodeResponse, status_code=201)
def create_discount_code(
    payload: DiscountCodeCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    code_norm = payload.code.strip().upper()
    if payload.discount_percent is None and payload.discount_amount is None:
        raise HTTPException(status_code=422, detail="Provide discount_percent or discount_amount.")
    if payload.valid_from and payload.valid_until and _ensure_utc(payload.valid_from) > _ensure_utc(payload.valid_until):
        raise HTTPException(status_code=422, detail="valid_from must be on or before valid_until.")

    data = payload.model_dump()
    data["code"] = code_norm
    if is_theater_scoped(current_admin):
        data["theater_id"] = get_scoped_theater_id(current_admin, data.get("theater_id"))
    dup_q = db.query(DiscountCode).filter(DiscountCode.code == code_norm)
    if data.get("theater_id"):
        dup_q = dup_q.filter(DiscountCode.theater_id == data["theater_id"])
    else:
        dup_q = dup_q.filter(DiscountCode.theater_id.is_(None))
    if dup_q.first():
        raise HTTPException(status_code=409, detail="Discount code already exists for this scope.")
    dc = DiscountCode(id=str(uuid.uuid4()), **data)
    db.add(dc)
    db.flush()
    record_activity(
        db,
        actor=current_admin,
        action="discount.created",
        entity_type="discount_code",
        entity_id=dc.id,
        summary=f"Created discount code {dc.code}",
    )
    db.commit()
    db.refresh(dc)
    return dc


@router.patch("/discount-codes/{code_id}", response_model=DiscountCodeResponse)
def update_discount_code(
    code_id: str,
    payload: DiscountCodeUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    dc = db.query(DiscountCode).filter(DiscountCode.id == code_id).first()
    if not dc:
        raise HTTPException(status_code=404, detail="Discount code not found.")
    assert_theater_access(current_admin, dc.theater_id)
    updates = payload.model_dump(exclude_unset=True)
    new_pct = updates.get("discount_percent", dc.discount_percent)
    new_amt = updates.get("discount_amount", dc.discount_amount)
    if new_pct is None and new_amt is None:
        raise HTTPException(status_code=422, detail="Provide discount_percent or discount_amount.")
    new_from = updates.get("valid_from", dc.valid_from)
    new_until = updates.get("valid_until", dc.valid_until)
    if new_from and new_until and _ensure_utc(new_from) > _ensure_utc(new_until):
        raise HTTPException(status_code=422, detail="valid_from must be on or before valid_until.")
    for key, val in updates.items():
        setattr(dc, key, val)
    record_activity(
        db,
        actor=current_admin,
        action="discount.updated",
        entity_type="discount_code",
        entity_id=dc.id,
        summary=f"Updated discount code {dc.code}",
        details=payload.model_dump(exclude_unset=True, mode="json"),
    )
    db.commit()
    db.refresh(dc)
    return dc


@router.delete("/discount-codes/{code_id}")
def delete_discount_code(
    code_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    dc = db.query(DiscountCode).filter(DiscountCode.id == code_id).first()
    if not dc:
        raise HTTPException(status_code=404, detail="Discount code not found.")
    assert_theater_access(current_admin, dc.theater_id)
    dc.is_active = False
    record_activity(
        db,
        actor=current_admin,
        action="discount.deactivated",
        entity_type="discount_code",
        entity_id=dc.id,
        summary=f"Deactivated discount code {dc.code}",
    )
    db.commit()
    return {"message": "Discount code deactivated.", "code_id": code_id}

