"""Movie and show browsing routes (public, no auth required)."""

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.db.session import get_db
from app.models.movie import Movie, MovieEmbedding
from app.models.theater import Screen, Show, ShowSeat, ShowSeatStatus, Theater
from app.schemas import MovieResponse, SemanticMovieResponse, ShowResponse
from app.services import embedding_service
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/movies", tags=["Movies & Shows"])


@router.get("/cities", response_model=List[str])
def list_cities(db: Session = Depends(get_db)):
    """List all cities that have active theaters."""
    rows = (
        db.query(Theater.city)
        .filter(Theater.is_active == True)
        .distinct()
        .order_by(Theater.city)
        .all()
    )
    cities = [r[0] for r in rows if r[0]]
    if "Nashik" in cities:
        cities.remove("Nashik")
        cities.insert(0, "Nashik")
    return cities


@router.get("", response_model=List[MovieResponse])
def list_movies(
    response: Response,
    show_date: Optional[date] = Query(None, alias="date", description="Filter by show date (YYYY-MM-DD)"),
    genre: Optional[str] = Query(None),
    language: Optional[str] = Query(None),
    screen: Optional[str] = Query(None, description="Filter by screen format or screen number"),
    city: Optional[str] = Query(None, description="Filter movies with upcoming shows in this city"),
    theater_slug: Optional[str] = Query(None, description="Filter movies showing at a specific theater storefront"),
    only_with_shows: bool = Query(False, description="If true, return only movies that have active upcoming shows"),
    q: Optional[str] = Query(None, description="Search query across title, description, genre"),
    search: Optional[str] = Query(None, description="Legacy alias for q"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
):
    """List active movies with optional date, language, genre, screen, and text filters."""
    query = db.query(Movie).filter(Movie.is_active == True)
    term = q or search
    if term:
        query = query.filter(
            Movie.title.ilike(f"%{term}%")
            | Movie.description.ilike(f"%{term}%")
            | Movie.genre.ilike(f"%{term}%")
        )
    if genre:
        query = query.filter(Movie.genre.ilike(f"%{genre}%"))
    if language:
        query = query.filter(Movie.language.ilike(f"%{language}%"))

    if show_date is not None or screen is not None or (city and city.strip()) or (theater_slug and theater_slug.strip()) or only_with_shows:
        now = datetime.now(timezone.utc)
        show_q = (
            db.query(Show.movie_id)
            .join(Screen, Screen.id == Show.screen_id)
            .join(Theater, Theater.id == Screen.theater_id)
            .filter(
                Show.is_active == True,
                Show.show_status.in_(["Active", "Scheduled"]),
                Theater.is_active == True,
                Theater.status == "Active",
                Show.show_datetime > now,
            )
        )
        if theater_slug and theater_slug.strip():
            show_q = show_q.filter(func.lower(Theater.slug) == theater_slug.strip().lower())
        if city and city.strip():
            show_q = show_q.filter(func.lower(Theater.city) == city.strip().lower())
        if show_date is not None:
            ist = ZoneInfo("Asia/Kolkata")
            day_start_utc = datetime(show_date.year, show_date.month, show_date.day, tzinfo=ist).astimezone(timezone.utc)
            day_end_utc = day_start_utc + timedelta(days=1)
            show_q = show_q.filter(Show.show_datetime >= day_start_utc, Show.show_datetime < day_end_utc)
        if screen is not None:
            if screen.isdigit():
                show_q = show_q.filter(Screen.screen_number == int(screen))
            else:
                show_q = show_q.filter(Screen.screen_format.ilike(f"%{screen}%"))
        movie_ids = [row[0] for row in show_q.distinct().all()]
        if not movie_ids:
            response.headers["X-Total-Count"] = "0"
            response.headers["X-Page"] = str(page)
            response.headers["X-Page-Size"] = str(page_size)
            return []
        query = query.filter(Movie.id.in_(movie_ids))

    return paginate_query(query.order_by(Movie.title), page=page, page_size=page_size, response=response)


@router.get("/search/semantic", response_model=List[SemanticMovieResponse])
def semantic_movie_search(
    q: str = Query(..., min_length=2, description="Natural-language movie query (PII masked before embedding)"),
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
):
    """
    Semantic cosine search over MovieEmbedding (pgvector).
    Masks PII before embedding. Returns 503 if local embedder or pgvector is unavailable.
    """
    if not embedding_service.is_embedder_available():
        raise HTTPException(
            status_code=503,
            detail="Semantic search is unavailable because the local embedding model is not loaded.",
        )

    dialect = db.bind.dialect.name if db.bind is not None else "unknown"
    try:
        query_vec = embedding_service.embed_text(q)
    except embedding_service.EmbeddingUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if dialect == "postgresql":
        dist_col = MovieEmbedding.embedding.cosine_distance(query_vec).label("distance")
        rows = (
            db.query(Movie, dist_col)
            .join(MovieEmbedding, MovieEmbedding.movie_id == Movie.id)
            .filter(Movie.is_active == True)
            .order_by(dist_col.asc())
            .limit(limit)
            .all()
        )
        results = []
        for movie, distance in rows:
            item = MovieResponse.model_validate(movie).model_dump()
            item["score"] = round(max(0.0, 1.0 - float(distance)), 4)
            results.append(SemanticMovieResponse(**item))
        return results

    # In SQLite test runs, support cosine ranking ONLY when a test embedder was explicitly injected;
    # otherwise reflect pgvector unavailability cleanly.
    if embedding_service._embedder_fn is None:
        raise HTTPException(
            status_code=503,
            detail="Semantic search requires PostgreSQL with pgvector.",
        )

    rows = (
        db.query(Movie, MovieEmbedding)
        .join(MovieEmbedding, MovieEmbedding.movie_id == Movie.id)
        .filter(Movie.is_active == True)
        .all()
    )
    scored = []
    for movie, emb in rows:
        vec = list(emb.embedding) if emb.embedding is not None else []
        score = round(embedding_service.cosine_similarity(query_vec, vec), 4)
        item = MovieResponse.model_validate(movie).model_dump()
        item["score"] = score
        scored.append(SemanticMovieResponse(**item))
    scored.sort(key=lambda r: r.score, reverse=True)
    return scored[:limit]


@router.get("/{movie_id}", response_model=MovieResponse)
def get_movie(movie_id: str, db: Session = Depends(get_db)):
    """Get a single movie by ID."""
    movie = db.query(Movie).filter(Movie.id == movie_id, Movie.is_active == True).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    return movie


@router.get("/{movie_id}/shows", response_model=List[ShowResponse])
def get_shows_for_movie(
    movie_id: str,
    date_filter: Optional[date] = Query(None, alias="date", description="Filter by date (YYYY-MM-DD)"),
    show_date_alias: Optional[date] = Query(
        None, alias="show_date", deprecated=True, description="Deprecated alias for date"
    ),
    city: Optional[str] = Query(None, description="Filter shows by theater city"),
    db: Session = Depends(get_db),
):
    """List upcoming shows for a movie with pricing, screen details, and available seat count."""
    movie = db.query(Movie).filter(Movie.id == movie_id, Movie.is_active == True).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")

    now = datetime.now(timezone.utc)
    q = (
        db.query(Show)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Theater, Theater.id == Screen.theater_id)
        .options(joinedload(Show.screen).joinedload(Screen.theater))
        .filter(
            Show.movie_id == movie_id,
            Show.is_active == True,
            Show.show_status.in_(["Active", "Scheduled"]),
            Theater.is_active == True,
            Theater.status == "Active",
            Show.show_datetime > now,
        )
    )
    if city and city.strip():
        q = q.filter(func.lower(Theater.city) == city.strip().lower())
    effective_date = date_filter or show_date_alias
    if effective_date:
        ist = ZoneInfo("Asia/Kolkata")
        day_start_utc = datetime(effective_date.year, effective_date.month, effective_date.day, tzinfo=ist).astimezone(timezone.utc)
        day_end_utc = day_start_utc + timedelta(days=1)
        q = q.filter(Show.show_datetime >= day_start_utc, Show.show_datetime < day_end_utc)

    shows = q.order_by(Show.show_datetime).all()

    results = []
    for show in shows:
        available_count = (
            db.query(func.count(ShowSeat.id))
            .filter(ShowSeat.show_id == show.id, ShowSeat.status == ShowSeatStatus.available)
            .scalar()
        )
        show_data = ShowResponse.model_validate(show)
        show_data.available_seats = available_count
        results.append(show_data)

    return results
