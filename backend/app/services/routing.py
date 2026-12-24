"""Road-routing service using OSRM with honest Haversine straight-line fallback.

- Uses OpenStreetMap road geometry via an OSRM-compatible endpoint (default:
  https://router.project-osrm.org — no private API keys required).
- NEVER claims live traffic conditions.
- Falls back gracefully to straight-line Haversine distance whenever OSRM is
  unreachable, times out, or returns no route (with estimated_minutes=None so
  no travel time is fabricated).
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass

import httpx

CACHE_TTL_SECONDS = 60.0
OSRM_TIMEOUT_SECONDS = 3.5

# Key: (base_url, rounded_lat1, rounded_lng1, rounded_lat2, rounded_lng2) -> (expires_at, RouteEstimate)
_route_cache: dict[tuple[str, float, float, float, float], tuple[float, "RouteEstimate"]] = {}


@dataclass(frozen=True)
class RouteEstimate:
    distance_km: float
    straight_line_km: float
    estimated_minutes: float | None
    route_source: str  # "osrm_road" | "haversine_fallback"
    routing_note: str


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


async def compute_road_route(
    routing_base_url: str,
    from_lat: float,
    from_lng: float,
    to_lat: float,
    to_lng: float,
) -> RouteEstimate:
    """Compute road distance and duration via OSRM, falling back to Haversine honestly."""
    straight = round(haversine_km(from_lat, from_lng, to_lat, to_lng), 2)
    base = routing_base_url.strip().rstrip("/")
    if not base:
        return RouteEstimate(
            distance_km=straight,
            straight_line_km=straight,
            estimated_minutes=None,
            route_source="haversine_fallback",
            routing_note="Straight-line Haversine distance (road routing disabled — no live traffic data).",
        )

    cache_key = (base, round(from_lat, 4), round(from_lng, 4), round(to_lat, 4), round(to_lng, 4))
    now = time.monotonic()
    cached = _route_cache.get(cache_key)
    if cached and cached[0] > now:
        return cached[1]

    url = f"{base}/route/v1/driving/{from_lng},{from_lat};{to_lng},{to_lat}?overview=false"
    try:
        async with httpx.AsyncClient(timeout=OSRM_TIMEOUT_SECONDS) as client:
            resp = await client.get(url)
        if resp.status_code == 200:
            data = resp.json()
            routes = data.get("routes") or []
            if data.get("code") == "Ok" and routes:
                dist_m = float(routes[0]["distance"])
                dur_s = float(routes[0]["duration"])
                estimate = RouteEstimate(
                    distance_km=round(dist_m / 1000.0, 2),
                    straight_line_km=straight,
                    estimated_minutes=round(dur_s / 60.0, 1),
                    route_source="osrm_road",
                    routing_note="Estimated driving road route via OSRM (no live traffic data).",
                )
                _route_cache[cache_key] = (now + CACHE_TTL_SECONDS, estimate)
                return estimate
    except Exception:
        # Honest fallback on timeout/network failure — never fabricate ETA.
        pass

    return RouteEstimate(
        distance_km=straight,
        straight_line_km=straight,
        estimated_minutes=None,
        route_source="haversine_fallback",
        routing_note="Straight-line Haversine fallback (road routing unavailable — no live traffic data).",
    )
