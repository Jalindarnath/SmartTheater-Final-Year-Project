"""Public theater listing & free OpenStreetMap Overpass cinema discovery + Admin bulk import."""

from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import require_admin
from app.db.session import get_db
from app.models.theater import Screen, Seat, SeatType, Theater
from app.models.user import User
from app.schemas import TheaterResponse
from app.services.activity_service import record_activity
from app.services.theater_discovery_service import (
    TheaterDiscoveryError,
    discover_theaters_in_city,
)
from app.utils.rate_limit import rate_limit_dependency

router = APIRouter(prefix="/theaters", tags=["Movies & Shows"])
admin_router = APIRouter(prefix="/admin/theaters", tags=["Admin Operations"])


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
    q = db.query(Theater).filter(Theater.is_active == True)
    if city and city.strip():
        q = q.filter(func.lower(Theater.city) == city.strip().lower())
    return q.order_by(Theater.distance_km.asc().nullslast(), Theater.name.asc()).all()


@router.get(
    "/discover",
    dependencies=[Depends(rate_limit_dependency("theater_discover", lambda: 20, 60))],
)
def discover_city_theaters(
    city: str = Query(..., min_length=2, max_length=100, description="Indian city name"),
    radius_km: Optional[int] = Query(None, ge=2, le=60),
    refresh: bool = Query(False, description="Bypass cache and query Overpass API fresh"),
):
    """
    Free real-world cinema discovery via OpenStreetMap (Nominatim + Overpass API).
    Returns venue details (name, address, distance, phone, website, screens, accessibility).
    Does NOT include live showtimes or ticket pricing.
    """
    try:
        return discover_theaters_in_city(city, radius_km=radius_km, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TheaterDiscoveryError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@admin_router.post("/import")
def import_discovered_theaters(
    payload: TheaterBulkImportRequest,
    current_admin: User = Depends(require_admin),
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
