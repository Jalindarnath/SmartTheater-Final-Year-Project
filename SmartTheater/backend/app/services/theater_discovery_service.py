"""
Free real-world cinema discovery service powered by OpenStreetMap
(Nominatim geocoding + Overpass API amenity=cinema lookup).

Requires zero API keys. Returns venue details only (name, address, coordinates,
distance from city center, phone, website, screen count, wheelchair access, hours).
Results are cached in memory for 6 hours to keep lookups fast and respectful of OSM limits.
"""

from __future__ import annotations

import json
import logging
import math
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Optional

logger = logging.getLogger(__name__)

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
USER_AGENT = "SmartTheater-FYP/1.0 (Academic Final Year Project)"

CACHE_TTL_SECONDS = 6 * 3600
_cache_lock = threading.Lock()
_cache: dict[str, tuple[float, dict[str, Any]]] = {}

# Query aliases / larger search radii for metro agglomerations
CITY_SEARCH_OVERRIDES: dict[str, tuple[str, int]] = {
    "delhi ncr": ("New Delhi", 35000),
    "mumbai": ("Mumbai", 35000),
    "bengaluru": ("Bengaluru", 35000),
    "hyderabad": ("Hyderabad", 35000),
    "chennai": ("Chennai", 30000),
    "kolkata": ("Kolkata", 30000),
    "pune": ("Pune", 30000),
    "ahmedabad": ("Ahmedabad", 28000),
    "nashik": ("Nashik", 60000),
    "goa": ("Panaji, Goa", 40000),
    "chhatrapati sambhajinagar": ("Aurangabad, Maharashtra", 25000),
}

# Verified real cinemas for cities where OpenStreetMap currently lacks amenity=cinema tags
CURATED_CITY_CINEMAS: dict[str, list[dict[str, Any]]] = {
    "nashik": [
        {
            "osm_id": "dir/nashik-moviemax-zone",
            "name": "MovieMax (The Zone) · College Road",
            "location": "Near Vitthal Mandir, College Road, Nashik, Maharashtra 422005",
            "city": "Nashik",
            "distance_km": 2.9,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-mukta-a2",
            "name": "Mukta A2 Cinemas · Regimental Plaza",
            "location": "Regimental Plaza Mall, near Bytco Point, Nashik Road, Nashik 422101",
            "city": "Nashik",
            "distance_km": 8.2,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-divya-cidco",
            "name": "Divya Cinemas · Trimurti Chowk",
            "location": "Purab Paschim Plaza, Trimurti Chowk, CIDCO, Nashik 422008",
            "city": "Nashik",
            "distance_km": 5.4,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-vijay-mamta",
            "name": "Vijay Mamta Cinemas · Upnagar",
            "location": "Nashik-Pune Road, Tagore Nagar, Upnagar, Nashik 422006",
            "city": "Nashik",
            "distance_km": 6.8,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-ozone-ojhar",
            "name": "Ozone Cinema · Ojhar",
            "location": "Ozone Mall, Mumbai-Agra Highway, Ojhar, Nashik, Maharashtra 422206",
            "city": "Nashik",
            "distance_km": 22.0,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-raviraj-niphad",
            "name": "Raviraj Theatre · Niphad",
            "location": "Runwal Nagar, Behind Shani Mandir, Niphad, Nashik, Maharashtra 422303",
            "city": "Nashik",
            "distance_km": 38.0,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-pratap-sinnar",
            "name": "Pratap Talkies · Sinnar",
            "location": "Sinnar, Nashik District, Maharashtra 422103",
            "city": "Nashik",
            "distance_km": 28.0,
            "source": "Directory",
        },
        {
            "osm_id": "dir/nashik-laxmi-yeola",
            "name": "Laxmi Cineplex · Yeola",
            "location": "Babulgaonkar Wada, Yeola, Nashik District, Maharashtra 423401",
            "city": "Nashik",
            "distance_km": 58.0,
            "source": "Directory",
        },
    ],
}


class TheaterDiscoveryError(RuntimeError):
    """Raised when external OpenStreetMap discovery services cannot be reached."""


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _geocode_city(city: str, timeout: float = 8.0) -> tuple[float, float, str]:
    key = city.strip().lower()
    query_name = CITY_SEARCH_OVERRIDES.get(key, (city.strip(), 25000))[0]
    params = urllib.parse.urlencode(
        {"q": f"{query_name}, India", "format": "json", "limit": "1"}
    )
    req = urllib.request.Request(
        f"{NOMINATIM_URL}?{params}",
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        raise TheaterDiscoveryError(f"Could not geocode city '{city}': {exc}") from exc

    if not data:
        raise TheaterDiscoveryError(f"City '{city}' could not be located on OpenStreetMap.")

    top = data[0]
    return float(top["lat"]), float(top["lon"]), str(top.get("display_name") or city)


def _query_overpass(lat: float, lon: float, radius_m: int, timeout: float = 15.0) -> list[dict[str, Any]]:
    overpass_ql = (
        f"[out:json][timeout:18];"
        f"("
        f'node["amenity"="cinema"](around:{radius_m},{lat},{lon});'
        f'way["amenity"="cinema"](around:{radius_m},{lat},{lon});'
        f'relation["amenity"="cinema"](around:{radius_m},{lat},{lon});'
        f");"
        f"out center tags;"
    )
    body = urllib.parse.urlencode({"data": overpass_ql}).encode("utf-8")

    last_err: Optional[Exception] = None
    for endpoint in OVERPASS_ENDPOINTS:
        req = urllib.request.Request(
            endpoint,
            data=body,
            headers={
                "User-Agent": USER_AGENT,
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                return payload.get("elements", [])
        except Exception as exc:
            logger.warning("Overpass endpoint %s failed: %s", endpoint, exc)
            last_err = exc
            continue

    raise TheaterDiscoveryError(f"OpenStreetMap Overpass API unavailable: {last_err}")


def _format_address(tags: dict[str, Any], city: str) -> str:
    parts = []
    street = " ".join(p for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p).strip()
    for val in (
        street,
        tags.get("addr:suburb") or tags.get("addr:neighbourhood"),
        tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:district") or city,
    ):
        clean = (val or "").strip()
        if clean and clean.lower() not in {p.lower() for p in parts}:
            parts.append(clean)
    return ", ".join(parts) if parts else city


def _parse_int(value: Any) -> Optional[int]:
    if value is None:
        return None
    try:
        n = int(str(value).strip())
        return n if n > 0 else None
    except ValueError:
        return None


def discover_theaters_in_city(
    city: str,
    *,
    radius_km: Optional[int] = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """
    Fetch real-world cinemas mapped in OpenStreetMap for the given Indian city.
    Returns { city, source, count, cached, center, radius_km, theaters: [...] }.
    """
    clean_city = (city or "").strip()
    if len(clean_city) < 2:
        raise ValueError("City name must be at least 2 characters.")

    key = clean_city.lower()
    default_radius_m = CITY_SEARCH_OVERRIDES.get(key, (clean_city, 25000))[1]
    effective_radius_m = max(2000, min(60000, radius_km * 1000)) if radius_km else default_radius_m
    cache_key = f"{key}:{effective_radius_m}"

    if not force_refresh:
        with _cache_lock:
            hit = _cache.get(cache_key)
            if hit and (time.monotonic() - hit[0]) < CACHE_TTL_SECONDS:
                cached_res = dict(hit[1])
                cached_res["cached"] = True
                return cached_res

    lat, lon, display_name = _geocode_city(clean_city)
    elements = _query_overpass(lat, lon, effective_radius_m)

    seen_names: set[str] = set()
    theaters: list[dict[str, Any]] = []
    for el in elements:
        tags = el.get("tags") or {}
        name = (tags.get("name") or tags.get("name:en") or "").strip()
        if not name:
            continue

        norm_name = " ".join(name.lower().split())
        if norm_name in seen_names:
            continue
        seen_names.add(norm_name)

        el_lat = el.get("lat")
        el_lon = el.get("lon")
        if (el_lat is None or el_lon is None) and isinstance(el.get("center"), dict):
            el_lat = el["center"].get("lat")
            el_lon = el["center"].get("lon")

        dist_km: Optional[float] = None
        if el_lat is not None and el_lon is not None:
            dist_km = round(_haversine_km(lat, lon, float(el_lat), float(el_lon)), 1)

        theaters.append(
            {
                "osm_id": f"{el.get('type', 'node')}/{el.get('id')}",
                "name": name,
                "location": _format_address(tags, clean_city),
                "city": clean_city,
                "latitude": float(el_lat) if el_lat is not None else None,
                "longitude": float(el_lon) if el_lon is not None else None,
                "distance_km": dist_km,
                "operator": tags.get("operator") or tags.get("brand"),
                "screens": _parse_int(tags.get("screen")),
                "phone": tags.get("phone") or tags.get("contact:phone"),
                "website": tags.get("website") or tags.get("contact:website"),
                "wheelchair": tags.get("wheelchair"),
                "opening_hours": tags.get("opening_hours"),
            }
        )

    # Append curated real cinemas when OSM has sparse/missing coverage for this city
    for extra in CURATED_CITY_CINEMAS.get(key, []):
        norm_name = " ".join(extra["name"].lower().split())
        base_name = norm_name.split("·")[0].strip()
        if norm_name in seen_names or any(s == base_name or s.startswith(base_name) or base_name.startswith(s) for s in seen_names):
            continue
        seen_names.add(norm_name)
        theaters.append({
            "latitude": None,
            "longitude": None,
            "operator": None,
            "screens": None,
            "phone": None,
            "website": None,
            "wheelchair": None,
            "opening_hours": None,
            **extra,
        })

    theaters.sort(key=lambda t: (t["distance_km"] if t["distance_km"] is not None else 9999.0, t["name"].lower()))

    result = {
        "city": clean_city,
        "resolved_place": display_name,
        "source": "OpenStreetMap Overpass API",
        "radius_km": round(effective_radius_m / 1000),
        "count": len(theaters),
        "cached": False,
        "center": {"lat": lat, "lon": lon},
        "theaters": theaters,
    }
    with _cache_lock:
        _cache[cache_key] = (time.monotonic(), result)
    return result
