"""Public theater listing & free OpenStreetMap Overpass cinema discovery + Admin bulk import."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    get_scoped_theater_id,
    require_admin,
    require_super_admin,
    require_theater_operator,
)
from app.core.security import hash_password
from app.db.session import get_db
from app.models.movie import Movie
from app.models.theater import Screen, Seat, SeatType, Show, ShowSeat, ShowSeatStatus, Theater
from app.models.user import User, UserRole
from app.schemas import (
    MovieResponse,
    ShowResponse,
    TheaterRegisterRequest,
    TheaterResponse,
    TheaterStatusUpdateRequest,
    TheaterUpdateRequest,
)
from app.services.activity_service import record_activity
from app.services.theater_discovery_service import (
    TheaterDiscoveryError,
    discover_theaters_in_city,
)
from app.utils.rate_limit import rate_limit_dependency

router = APIRouter(prefix="/theaters", tags=["Movies & Shows"])
admin_router = APIRouter(prefix="/admin/theaters", tags=["Admin Operations"])


def _slugify(value: str) -> str:
    text = (value or "theater").lower()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:140] or "theater"


def _make_unique_slug(db: Session, name: str, city: str) -> str:
    base = _slugify(f"{name}-{city}" if city and city.lower() not in (name or "").lower() else name)
    candidate = base
    counter = 2
    while db.query(Theater.id).filter(Theater.slug == candidate).first():
        candidate = f"{base}-{counter}"
        counter += 1
    return candidate


class DiscoveredTheaterImportItem(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    location: str = Field(..., min_length=2, max_length=200)
    distance_km: Optional[float] = Field(None, ge=0.0)


class TheaterBulkImportRequest(BaseModel):
    city: str = Field(..., min_length=2, max_length=100)
    theaters: List[DiscoveredTheaterImportItem] = Field(..., min_length=1, max_length=200)
    create_default_screen: bool = True


@router.get("", response_model=List[TheaterResponse])
def list_public_theaters(
    city: Optional[str] = Query(None, description="Filter active SmartTheater venues by city"),
    db: Session = Depends(get_db),
):
    q = db.query(Theater).filter(Theater.is_active == True, Theater.status == "Active")
    if city and city.strip():
        q = q.filter(func.lower(Theater.city) == city.strip().lower())
    return q.order_by(Theater.distance_km.asc().nullslast(), Theater.name.asc()).all()


@router.get("/slug/{slug}")
def get_theater_storefront(slug: str, db: Session = Depends(get_db)):
    """Public branded storefront for an independent theater. Only movies with active upcoming shows appear."""
    theater = (
        db.query(Theater)
        .filter(Theater.slug == slug.strip().lower(), Theater.is_active == True, Theater.status == "Active")
        .first()
    )
    if not theater:
        raise HTTPException(status_code=404, detail="Theater storefront not found.")

    now = datetime.now(timezone.utc)
    shows = (
        db.query(Show)
        .join(Screen, Screen.id == Show.screen_id)
        .join(Movie, Movie.id == Show.movie_id)
        .options(joinedload(Show.movie), joinedload(Show.screen).joinedload(Screen.theater))
        .filter(
            Screen.theater_id == theater.id,
            Show.is_active == True,
            Show.show_status.in_(["Active", "Scheduled"]),
            Show.show_datetime > now,
            Movie.is_active == True,
        )
        .order_by(Show.show_datetime.asc())
        .all()
    )

    movies_map: dict[str, dict] = {}
    serialized_shows: list[dict] = []
    for sh in shows:
        avail = (
            db.query(func.count(ShowSeat.id))
            .filter(ShowSeat.show_id == sh.id, ShowSeat.status == ShowSeatStatus.available)
            .scalar()
            or 0
        )
        sh_resp = ShowResponse.model_validate(sh)
        sh_resp.movie_title = sh.movie.title if sh.movie else None
        sh_resp.available_seats = int(avail)
        serialized_shows.append(sh_resp.model_dump(mode="json"))

        if sh.movie and sh.movie.id not in movies_map:
            m_data = MovieResponse.model_validate(sh.movie).model_dump(mode="json")
            m_data["upcoming_show_count"] = 0
            movies_map[sh.movie.id] = m_data
        if sh.movie:
            movies_map[sh.movie.id]["upcoming_show_count"] += 1

    screens = (
        db.query(Screen)
        .filter(Screen.theater_id == theater.id)
        .order_by(Screen.screen_number.asc())
        .all()
    )
    return {
        "theater": TheaterResponse.model_validate(theater).model_dump(mode="json"),
        "screens_count": len(screens),
        "movies": list(movies_map.values()),
        "shows": serialized_shows,
    }


@router.post("/register", status_code=201)
def register_theater(
    payload: TheaterRegisterRequest,
    db: Session = Depends(get_db),
):
    """Self-service registration for an independent cinema theater + owner (Theater Admin) account."""
    owner_email = str(payload.owner_email).strip().lower()
    if db.query(User).filter(func.lower(User.email) == owner_email).first():
        raise HTTPException(status_code=409, detail="An account with this owner email already exists.")

    slug = _make_unique_slug(db, payload.theater_name.strip(), payload.city.strip())
    theater = Theater(
        id=str(uuid.uuid4()),
        name=payload.theater_name.strip(),
        slug=slug,
        location=payload.location.strip(),
        city=payload.city.strip(),
        contact_phone=payload.contact_phone,
        contact_email=str(payload.contact_email).strip().lower() if payload.contact_email else owner_email,
        description=payload.description,
        website_url=payload.website_url,
        operating_hours=payload.operating_hours or "09:00 AM – 11:30 PM",
        facilities=payload.facilities or [],
        brand_color=payload.brand_color or "#00d4ff",
        status="Pending",
        is_active=True,
    )
    db.add(theater)
    db.flush()

    owner = User(
        id=str(uuid.uuid4()),
        full_name=payload.owner_name.strip(),
        email=owner_email,
        mobile=payload.owner_mobile,
        hashed_password=hash_password(payload.owner_password),
        role=UserRole.theater_admin,
        theater_id=theater.id,
        is_active=True,
    )
    db.add(owner)
    db.flush()

    record_activity(
        db,
        actor=owner,
        action="theater.registered",
        entity_type="theater",
        entity_id=theater.id,
        summary=f"Independent theater '{theater.name}' ({theater.city}) registered by {owner.full_name} — pending approval",
        details={"slug": slug, "city": theater.city},
    )
    db.commit()
    db.refresh(theater)
    return {
        "message": "Theater registration submitted and pending Super Admin approval. You can sign in to set up your screens and profile now.",
        "theater": TheaterResponse.model_validate(theater).model_dump(mode="json"),
        "owner_email": owner.email,
        "owner_role": owner.role.value,
    }


@router.get(
    "/discover",
    dependencies=[Depends(rate_limit_dependency("theater_discover", lambda: 20, 60))],
)
def discover_city_theaters(
    city: str = Query(..., min_length=2, max_length=100, description="Indian city name"),
    radius_km: Optional[int] = Query(None, ge=2, le=60),
    refresh: bool = Query(False, description="Bypass cache and query Overpass API fresh"),
    db: Session = Depends(get_db),
):
    """
    Return all cinemas for a city by combining SmartTheater's active PostgreSQL venues
    (bookable online) with real-world cinemas discovered via OpenStreetMap Overpass API.
    """
    clean_city = city.strip()
    if len(clean_city) < 2:
        raise HTTPException(status_code=422, detail="City name must be at least 2 characters.")

    # 1. Always load SmartTheater's own active theaters for this city first
    db_rows = (
        db.query(Theater)
        .filter(Theater.is_active == True, func.lower(Theater.city) == clean_city.lower())
        .order_by(Theater.distance_km.asc().nullslast(), Theater.name.asc())
        .all()
    )
    merged: list[dict] = []
    seen_names: set[str] = set()
    for t in db_rows:
        norm = " ".join(t.name.lower().split())
        if norm in seen_names:
            continue
        seen_names.add(norm)
        merged.append({
            "osm_id": f"db/{t.id}",
            "id": t.id,
            "slug": t.slug,
            "name": t.name,
            "location": t.location,
            "city": t.city,
            "brand_color": t.brand_color,
            "facilities": t.facilities,
            "latitude": None,
            "longitude": None,
            "distance_km": t.distance_km,
            "operator": None,
            "screens": None,
            "phone": t.contact_phone,
            "website": t.website_url,
            "wheelchair": None,
            "opening_hours": t.operating_hours,
            "bookable": True,
            "source": "SmartTheater",
        })

    # 2. Merge additional real cinemas from OpenStreetMap Overpass API (+ curated fallback)
    osm_error: Optional[str] = None
    osm_res = None
    try:
        osm_res = discover_theaters_in_city(clean_city, radius_km=radius_km, force_refresh=refresh)
        for item in osm_res.get("theaters", []):
            norm = " ".join((item.get("name") or "").lower().split())
            if not norm or norm in seen_names:
                continue
            seen_names.add(norm)
            merged.append({
                **item,
                "bookable": False,
                "source": item.get("source") or "OpenStreetMap",
            })
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TheaterDiscoveryError as exc:
        osm_error = str(exc)
        if not merged:
            raise HTTPException(status_code=503, detail=osm_error) from exc

    db_count = sum(1 for t in merged if t.get("bookable"))
    external_count = len(merged) - db_count
    return {
        "city": clean_city,
        "resolved_place": osm_res.get("resolved_place") if osm_res else clean_city,
        "source": "SmartTheater + OpenStreetMap",
        "radius_km": osm_res.get("radius_km", radius_km or 25) if osm_res else (radius_km or 25),
        "count": len(merged),
        "bookable_count": db_count,
        "external_count": external_count,
        "cached": bool(osm_res.get("cached")) if osm_res else False,
        "osm_error": osm_error,
        "center": osm_res.get("center") if osm_res else None,
        "theaters": merged,
    }


@admin_router.get("/my", response_model=TheaterResponse)
def get_my_theater_profile(
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    """Get the authenticated owner/manager's theater profile (Super Admin may pass theater_id)."""
    scoped_id = get_scoped_theater_id(current_user, theater_id)
    if not scoped_id:
        th = db.query(Theater).order_by(Theater.name.asc()).first()
    else:
        th = db.query(Theater).filter(Theater.id == scoped_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")
    return th


@admin_router.patch("/my", response_model=TheaterResponse)
def update_my_theater_profile(
    payload: TheaterUpdateRequest,
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Update the authenticated owner's theater profile & branding."""
    scoped_id = get_scoped_theater_id(current_user, theater_id)
    if not scoped_id:
        raise HTTPException(status_code=400, detail="Specify theater_id for Super Admin profile updates.")
    th = db.query(Theater).filter(Theater.id == scoped_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "slug" in updates and updates["slug"]:
        clean_slug = _slugify(updates["slug"])
        dup = db.query(Theater).filter(Theater.slug == clean_slug, Theater.id != th.id).first()
        if dup:
            raise HTTPException(status_code=409, detail="This storefront URL slug is already taken.")
        updates["slug"] = clean_slug
    for k, v in updates.items():
        setattr(th, k, v)
    record_activity(
        db,
        actor=current_user,
        action="theater.profile_updated",
        entity_type="theater",
        entity_id=th.id,
        summary=f"Updated theater profile '{th.name}'",
        details=updates,
    )
    db.commit()
    db.refresh(th)
    return th


@admin_router.patch("/{theater_id}/status", response_model=TheaterResponse)
def update_theater_status(
    theater_id: str,
    payload: TheaterStatusUpdateRequest,
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """Super Admin only: approve, set pending, or suspend a theater account."""
    th = db.query(Theater).filter(Theater.id == theater_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")
    old_status = th.status
    th.status = payload.status
    if payload.is_active is not None:
        th.is_active = payload.is_active
    else:
        th.is_active = payload.status != "Suspended"
    record_activity(
        db,
        actor=current_admin,
        action="theater.status_changed",
        entity_type="theater",
        entity_id=th.id,
        summary=f"Changed theater '{th.name}' status from {old_status} to {th.status}",
        details={"old_status": old_status, "new_status": th.status, "is_active": th.is_active},
    )
    db.commit()
    db.refresh(th)
    return th


@admin_router.post("/import")
def import_discovered_theaters(
    payload: TheaterBulkImportRequest,
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """
    Administrator: idempotently import discovered cinemas into PostgreSQL theaters table,
    optionally creating a default Screen 1 (2D, 8x10) for immediate show scheduling.
    """
    clean_city = payload.city.strip()
    existing_names = {
        " ".join(name.lower().split())
        for (name,) in db.query(Theater.name).filter(func.lower(Theater.city) == clean_city.lower()).all()
    }

    imported: list[dict] = []
    skipped: list[str] = []
    default_rows = ["A", "B", "C", "D", "E", "F", "G", "H"]
    premium_rows = {"F", "G", "H"}

    for item in payload.theaters:
        clean_name = item.name.strip()
        norm_name = " ".join(clean_name.lower().split())
        if norm_name in existing_names:
            skipped.append(clean_name)
            continue

        existing_names.add(norm_name)
        th = Theater(
            id=str(uuid.uuid4()),
            name=clean_name,
            location=item.location.strip(),
            city=clean_city,
            distance_km=item.distance_km,
            is_active=True,
        )
        db.add(th)
        db.flush()

        if payload.create_default_screen:
            sc = Screen(
                id=str(uuid.uuid4()),
                theater_id=th.id,
                screen_number=1,
                screen_format="2D",
                total_rows=8,
                total_cols=10,
            )
            db.add(sc)
            db.flush()
            for r_label in default_rows:
                stype = SeatType.premium if r_label in premium_rows else SeatType.standard
                for c_num in range(1, 11):
                    db.add(
                        Seat(
                            id=str(uuid.uuid4()),
                            screen_id=sc.id,
                            row_label=r_label,
                            seat_number=c_num,
                            seat_label=f"{r_label}{c_num}",
                            seat_type=stype,
                        )
                    )

        imported.append({"id": th.id, "name": th.name, "location": th.location, "city": th.city})

    if imported:
        record_activity(
            db,
            actor=current_admin,
            action="theater.bulk_imported",
            entity_type="theater",
            entity_id=clean_city,
            summary=f"Imported {len(imported)} cinema(s) in {clean_city} from OpenStreetMap",
            details={"city": clean_city, "imported_count": len(imported), "skipped_count": len(skipped)},
        )
    db.commit()

    return {
        "city": clean_city,
        "imported_count": len(imported),
        "skipped_count": len(skipped),
        "imported": imported,
        "skipped": skipped,
    }
