from datetime import timedelta
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.database.base import utc_now
from app.models.amenity import Amenity
from app.models.operator import Operator
from app.models.station import ChargingStation
from app.repositories.station_repo import StationRepository
from app.schemas.station import (
    AmenityOut,
    ConnectorOut,
    OperatorOut,
    StationDetailOut,
    StationListOut,
    StationOut,
)
from app.utils.geo import google_maps_nav_url


def _station_trust_note(station: ChargingStation) -> str:
    audit_verdict = getattr(station, "audit_verdict", None)
    if audit_verdict is not None:
        return {
            "confirmed_operational": (
                "Operational status confirmed by operator, official or recent check-in evidence. "
                "Live connector occupancy can still change; check the operator app."
            ),
            "confirmed_location_only": (
                "The charger or host location is independently confirmed, but working status is unproven. "
                "Check with the operator before relying on it."
            ),
            "plausible_listed": "Listed by a registry or aggregator only; not independently confirmed.",
            "contradicted_field": (
                "The audit found one or more material fields contradicted. Do not use this record for "
                "trip planning or navigation until corrected."
            ),
            "not_found": (
                "No site-specific public evidence was found. This does not prove the station does not exist; "
                "verify before relying on it."
            ),
        }.get(audit_verdict, "Station audit is pending; this record is not eligible for trip planning.")
    status_val = station.verification_status
    if status_val == "live_availability_confirmed":
        return "Live connector status received from an integrated feed."
    if status_val == "operational_status_verified":
        return "Location and connector specs verified from operator disclosures; live slot occupancy requires checking the operator app."
    if status_val == "location_verified":
        return "Coordinates and site verified; live charger occupancy is unknown."
    if status_val == "temporarily_unavailable":
        return "Marked temporarily unavailable; verify in operator app before routing."
    if status_val == "unknown_or_stale":
        return "Data may be outdated or incomplete; verify via official operator app or support phone."
    return "Listed from open registry; operator verification pending and live availability unknown."


VERIFICATION_CEILING_PCT = {
    "live_availability_confirmed": 98,
    "operational_status_verified": 92,
    "location_verified": 80,
    "listed": 78,
    "unknown_or_stale": 35,
    "temporarily_unavailable": 20,
}
VERIFICATION_DEFAULT_PCT = {
    "live_availability_confirmed": 95,
    "operational_status_verified": 88,
    "location_verified": 72,
    "listed": 60,
    "unknown_or_stale": 30,
    "temporarily_unavailable": 15,
}
VERIFIED_STATUSES = {
    "live_availability_confirmed", "operational_status_verified", "location_verified",
}


def _station_is_verified(station: ChargingStation) -> bool:
    audit_verdict = getattr(station, "audit_verdict", None)
    if audit_verdict is not None:
        return audit_verdict == "confirmed_operational"
    return station.verification_status in VERIFIED_STATUSES


def _station_navigation_eligible(station: ChargingStation) -> bool:
    audit_verdict = getattr(station, "audit_verdict", None)
    if audit_verdict is None:
        return True
    return bool(
        station.navigation_eligible
        and audit_verdict in {"confirmed_operational", "confirmed_location_only"}
        and station.access_level == "public"
        and station.is_active
    )


def _station_planner_eligible(station: ChargingStation) -> bool:
    audit_verdict = getattr(station, "audit_verdict", None)
    if audit_verdict is None:
        return True
    return bool(
        station.planner_eligible
        and station.navigation_eligible
        and audit_verdict == "confirmed_operational"
        and station.access_level == "public"
        and station.is_active
    )


def _station_verification_percent(station: ChargingStation) -> int:
    audit_verdict = getattr(station, "audit_verdict", None)
    base = _verification_percent(
        station.verification_status,
        float(station.confidence_score) if station.confidence_score is not None else None,
    )
    if audit_verdict is None:
        return base
    if audit_verdict == "confirmed_operational":
        return min(base, 95)
    if audit_verdict == "confirmed_location_only":
        return min(base, 70)
    if audit_verdict == "plausible_listed":
        return min(base, 45)
    return 0


def _verification_percent(status_val: str, confidence_score: float | None) -> int:
    ceiling = VERIFICATION_CEILING_PCT.get(status_val, 35)
    pct = VERIFICATION_DEFAULT_PCT.get(status_val, 30)
    if confidence_score is not None:
        pct = confidence_score if confidence_score > 1 else confidence_score * 100
    return round(max(0, min(ceiling, pct)))


def _is_open_24_hours(opening_hours: str | None) -> bool:
    if not opening_hours:
        return False
    value = opening_hours.lower().replace("\u2013", "-").replace("\u2014", "-")
    import re
    return bool(
        re.search(r"\b24\s*[x/]\s*7\b", value)
        or re.search(r"\b24\s*hours?\b", value)
        or re.search(r"\bopen\s+24\b", value)
        or re.search(r"\b00:00\s*-\s*(24:00|23:59)\b", value)
        or re.search(r"\b0:00\s*-\s*24:00\b", value)
    )

def _is_station_stale(station: ChargingStation, stale_days: int = 180) -> bool:
    ref = station.last_verified_at or station.data_updated_at or station.updated_at
    if ref is None:
        return True
    return ref < (utc_now() - timedelta(days=stale_days))


def serialize_station(station: ChargingStation, distance_km: float | None = None) -> StationOut:
    return StationOut(
        id=station.id,
        name=station.name,
        operator_id=station.operator_id,
        operator=OperatorOut.model_validate(station.operator) if station.operator else None,
        address=station.address,
        city=station.city,
        district=station.district,
        state=station.state,
        latitude=station.latitude,
        longitude=station.longitude,
        charging_type=station.charging_type,
        opening_hours=station.opening_hours,
        pricing_info=station.pricing_info if station.pricing_verified else None,
        pricing_verified=station.pricing_verified,
        amenities_summary=station.amenities_summary or [],
        official_station_url=station.official_station_url,
        phone=station.phone,
        source=station.source,
        source_id=station.source_id,
        verification_status=station.verification_status,
        confidence_score=(
            _station_verification_percent(station) / 100.0 if station.audit_verdict is None else None
        ),
        verification_percent=(
            _station_verification_percent(station) if station.audit_verdict is None else None
        ),
        is_verified=_station_is_verified(station),
        is_location_verified=(
            station.audit_verdict == "confirmed_location_only"
            if station.audit_verdict is not None
            else station.verification_status == "location_verified"
        ),
        audit_verdict=station.audit_verdict,
        audit_tier=station.audit_tier,
        access_level=station.access_level,
        planner_eligible=(
            _station_planner_eligible(station) if station.audit_verdict is not None else None
        ),
        navigation_eligible=(
            _station_navigation_eligible(station) if station.audit_verdict is not None else None
        ),
        canonical_station_id=station.canonical_station_id,
        google_place_id=station.google_place_id,
        is_open_24_hours=_is_open_24_hours(station.opening_hours),
        last_verified_at=station.last_verified_at,
        data_updated_at=station.data_updated_at,
        is_active=station.is_active,
        connectors=[
            ConnectorOut(
                id=c.id,
                station_id=c.station_id,
                connector_type=c.connector_type,
                current_type=c.current_type,
                power_kw=float(c.power_kw) if c.power_kw is not None else None,
                connector_count=c.connector_count,
                operational_status=c.operational_status,
                availability_status=c.availability_status,
                availability_updated_at=c.availability_updated_at,
                power_semantics=c.power_semantics,
            )
            for c in station.connectors
        ],
        distance_km=distance_km,
        navigation_url=(
            google_maps_nav_url(
                station.latitude, station.longitude, station.name, station.address, station.google_place_id
            ) if _station_navigation_eligible(station) else None
        ),
        trust_note=_station_trust_note(station),
    )


def serialize_amenity(amenity: Amenity, distance_km: float | None = None) -> AmenityOut:
    return AmenityOut(
        id=amenity.id,
        name=amenity.name,
        category=amenity.category,
        address=amenity.address,
        city=amenity.city,
        latitude=amenity.latitude,
        longitude=amenity.longitude,
        opening_hours=amenity.opening_hours,
        rating=float(amenity.rating) if amenity.rating is not None else None,
        family_friendly_tags=amenity.family_friendly_tags or [],
        source=amenity.source,
        distance_km=distance_km,
        navigation_url=google_maps_nav_url(amenity.latitude, amenity.longitude),
    )


class StationService:
    def __init__(self, db: Session):
        self.db = db
        self.repo = StationRepository(db)

    def list_operators(self) -> list[Operator]:
        return self.repo.list_operators()

    def get_operator(self, operator_id: UUID) -> Operator:
        op = self.repo.get_operator(operator_id)
        if op is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Operator not found.")
        return op

    def list_stations(
        self,
        *,
        q: str | None = None,
        city: str | None = None,
        district: str | None = None,
        state: str | None = None,
        operator_slug: str | None = None,
        connector_type: str | None = None,
        min_power_kw: float | None = None,
        verification_status: str | None = None,
        page: int = 1,
        page_size: int = 25,
    ) -> StationListOut:
        stations, total = self.repo.list_stations(
            q=q,
            city=city,
            district=district,
            state=state,
            operator_slug=operator_slug,
            connector_type=connector_type,
            min_power_kw=min_power_kw,
            verification_status=verification_status,
            page=page,
            page_size=page_size,
        )
        return StationListOut(
            items=[serialize_station(s) for s in stations],
            total=total,
            page=page,
            page_size=page_size,
            has_next=total > page * page_size,
        )

    def list_regions(self) -> dict:
        rows = self.repo.list_station_regions()
        districts_by_state: dict[str, list[str]] = {}
        counts_by_state: dict[str, int] = {}
        for st, dist, cnt in rows:
            districts_by_state.setdefault(st, []).append(dist)
            counts_by_state[st] = counts_by_state.get(st, 0) + cnt
        return {
            "states": sorted(districts_by_state.keys()),
            "districts_by_state": districts_by_state,
            "counts_by_state": counts_by_state,
        }

    def nearby_stations(
        self,
        lat: float,
        lon: float,
        radius_km: float = 25.0,
        connector_type: str | None = None,
        limit: int = 30,
    ) -> list[StationOut]:
        pairs = self.repo.find_nearby_stations(
            lat, lon, radius_km=radius_km, connector_type=connector_type, limit=limit
        )
        return [serialize_station(s, distance_km=d) for s, d in pairs]

    def get_station_detail(self, station_id: UUID) -> StationDetailOut:
        station = self.repo.get_station(station_id)
        if station is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Station not found.")
        base = serialize_station(station)
        nearby_amenities = self.repo.find_nearby_amenities(
            station.latitude, station.longitude, radius_km=5.0, limit=12
        )
        return StationDetailOut(
            **base.model_dump(),
            nearby_amenities=[serialize_amenity(a, distance_km=d) for a, d in nearby_amenities],
            source_records_count=len(station.source_records),
            is_stale=_is_station_stale(station),
        )

    def nearby_amenities(
        self,
        lat: float,
        lon: float,
        radius_km: float = 4.0,
        category: str | None = None,
        limit: int = 20,
    ) -> list[AmenityOut]:
        pairs = self.repo.find_nearby_amenities(
            lat, lon, radius_km=radius_km, category=category, limit=limit
        )
        return [serialize_amenity(a, distance_km=d) for a, d in pairs]
