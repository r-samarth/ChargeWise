"""One-time, additive import of a Cloudflare D1 station snapshot into Render Postgres.

The export URL is supplied only through CHARGEWISE_D1_STATION_EXPORT_URL.
This script never deletes rows and does not read or write users, vehicles, trips,
trip stops, preferences, notifications, or activity.
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import urllib.request
from collections.abc import Iterable
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import text  # noqa: E402

from app.database.session import engine  # noqa: E402


def json_text(value: Any, default: Any) -> str:
    if value is None or value == "":
        value = default
    if isinstance(value, str):
        try:
            return json.dumps(json.loads(value), separators=(",", ":"))
        except json.JSONDecodeError:
            return json.dumps(default, separators=(",", ":"))
    return json.dumps(value, separators=(",", ":"))


def clipped(value: Any, limit: int) -> str | None:
    if value is None:
        return None
    return str(value)[:limit]


def sqlite_rows(db: sqlite3.Connection, table: str) -> list[dict[str, Any]]:
    exists = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    if not exists:
        return []
    return [dict(row) for row in db.execute(f'SELECT * FROM "{table}"')]


def batches(rows: list[dict[str, Any]], size: int = 500) -> Iterable[list[dict[str, Any]]]:
    for start in range(0, len(rows), size):
        yield rows[start:start + size]


def import_snapshot() -> dict[str, int]:
    export_url = os.getenv("CHARGEWISE_D1_STATION_EXPORT_URL", "").strip()
    if not export_url:
        print("D1 station snapshot import skipped (no one-time export URL configured).")
        return {}

    request = urllib.request.Request(
        export_url,
        headers={"User-Agent": "ChargeWise-Render-Snapshot-Importer/1.0"},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        dump = response.read()

    if not dump or len(dump) < 1024:
        raise RuntimeError("Cloudflare export was empty or unexpectedly small.")

    sqlite_db = sqlite3.connect(":memory:")
    sqlite_db.row_factory = sqlite3.Row
    sqlite_db.execute("PRAGMA foreign_keys=OFF")
    try:
        sqlite_db.executescript(dump.decode("utf-8"))
        station_rows = sqlite_rows(sqlite_db, "charging_stations")
        connector_rows = sqlite_rows(sqlite_db, "charging_connectors")
        operator_rows = sqlite_rows(sqlite_db, "operators")
        amenity_rows = sqlite_rows(sqlite_db, "amenities")
        vehicle_catalog_rows = sqlite_rows(sqlite_db, "ev_vehicle_catalog")
    finally:
        sqlite_db.close()

    active_count = sum(1 for row in station_rows if bool(row.get("is_active")))
    if active_count < 20_000:
        raise RuntimeError(
            f"Snapshot validation failed: expected a national catalogue, got only {active_count} active stations."
        )

    stats = {
        "active_stations_in_snapshot": active_count,
        "stations_upserted": 0,
        "connectors_upserted": 0,
        "operators_upserted": 0,
        "amenities_upserted": 0,
        "vehicle_catalog_upserted": 0,
    }

    operator_sql = text("""
        INSERT INTO operators (
          id, slug, name, official_website, android_app_url, ios_app_url,
          support_phone, support_email, payment_information, reservation_support,
          api_or_ocpi_information, created_at, updated_at
        ) VALUES (
          CAST(:id AS uuid), :slug, :name, :official_website, :android_app_url,
          :ios_app_url, :support_phone, :support_email, :payment_information,
          :reservation_support, :api_or_ocpi_information,
          CAST(:created_at AS timestamptz), CAST(:updated_at AS timestamptz)
        )
        ON CONFLICT (id) DO UPDATE SET
          slug=EXCLUDED.slug, name=EXCLUDED.name,
          official_website=EXCLUDED.official_website,
          android_app_url=EXCLUDED.android_app_url,
          ios_app_url=EXCLUDED.ios_app_url,
          support_phone=EXCLUDED.support_phone, support_email=EXCLUDED.support_email,
          payment_information=EXCLUDED.payment_information,
          reservation_support=EXCLUDED.reservation_support,
          api_or_ocpi_information=EXCLUDED.api_or_ocpi_information,
          updated_at=EXCLUDED.updated_at
    """)

    station_sql = text("""
        INSERT INTO charging_stations (
          id, name, operator_id, address, city, district, state, latitude, longitude,
          location, charging_type, opening_hours, pricing_info, pricing_verified,
          amenities_summary, official_station_url, phone, source, source_id,
          verification_status, confidence_score, last_verified_at, data_updated_at,
          is_active, created_at, updated_at
        ) VALUES (
          CAST(:id AS uuid), :name, CAST(:operator_id AS uuid), :address, :city,
          :district, :state, :latitude, :longitude,
          ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)::geography,
          :charging_type, :opening_hours, :pricing_info, :pricing_verified,
          CAST(:amenities_summary AS jsonb), :official_station_url, :phone,
          :source, :source_id, :verification_status, :confidence_score,
          CAST(:last_verified_at AS timestamptz),
          CAST(:data_updated_at AS timestamptz), :is_active,
          CAST(:created_at AS timestamptz), CAST(:updated_at AS timestamptz)
        )
        ON CONFLICT (id) DO UPDATE SET
          name=EXCLUDED.name, operator_id=EXCLUDED.operator_id,
          address=EXCLUDED.address, city=EXCLUDED.city, district=EXCLUDED.district,
          state=EXCLUDED.state, latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude,
          location=EXCLUDED.location, charging_type=EXCLUDED.charging_type,
          opening_hours=EXCLUDED.opening_hours, pricing_info=EXCLUDED.pricing_info,
          pricing_verified=EXCLUDED.pricing_verified,
          amenities_summary=EXCLUDED.amenities_summary,
          official_station_url=EXCLUDED.official_station_url,
          phone=EXCLUDED.phone, source=EXCLUDED.source, source_id=EXCLUDED.source_id,
          verification_status=EXCLUDED.verification_status,
          confidence_score=EXCLUDED.confidence_score,
          last_verified_at=EXCLUDED.last_verified_at,
          data_updated_at=EXCLUDED.data_updated_at,
          is_active=EXCLUDED.is_active, updated_at=EXCLUDED.updated_at
    """)

    connector_sql = text("""
        INSERT INTO charging_connectors (
          id, station_id, connector_type, current_type, power_kw, connector_count,
          operational_status, availability_status, availability_updated_at,
          created_at, updated_at
        ) VALUES (
          CAST(:id AS uuid), CAST(:station_id AS uuid), :connector_type,
          :current_type, :power_kw, :connector_count, :operational_status,
          :availability_status, CAST(:availability_updated_at AS timestamptz),
          CAST(:created_at AS timestamptz), CAST(:updated_at AS timestamptz)
        )
        ON CONFLICT (id) DO UPDATE SET
          station_id=EXCLUDED.station_id, connector_type=EXCLUDED.connector_type,
          current_type=EXCLUDED.current_type, power_kw=EXCLUDED.power_kw,
          connector_count=EXCLUDED.connector_count,
          operational_status=EXCLUDED.operational_status,
          availability_status=EXCLUDED.availability_status,
          availability_updated_at=EXCLUDED.availability_updated_at,
          updated_at=EXCLUDED.updated_at
    """)

    amenity_sql = text("""
        INSERT INTO amenities (
          id, name, category, address, city, latitude, longitude, location,
          opening_hours, rating, family_friendly_tags, source, source_id,
          created_at, updated_at
        ) VALUES (
          CAST(:id AS uuid), :name, :category, :address, :city, :latitude, :longitude,
          ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)::geography,
          :opening_hours, :rating, CAST(:family_friendly_tags AS jsonb),
          :source, :source_id, CAST(:created_at AS timestamptz),
          CAST(:updated_at AS timestamptz)
        )
        ON CONFLICT (id) DO UPDATE SET
          name=EXCLUDED.name, category=EXCLUDED.category, address=EXCLUDED.address,
          city=EXCLUDED.city, latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude,
          location=EXCLUDED.location, opening_hours=EXCLUDED.opening_hours,
          rating=EXCLUDED.rating, family_friendly_tags=EXCLUDED.family_friendly_tags,
          source=EXCLUDED.source, source_id=EXCLUDED.source_id,
          updated_at=EXCLUDED.updated_at
    """)

    catalog_sql = text("""
        INSERT INTO ev_vehicle_catalog (
          id, manufacturer, model, variant, model_year, battery_capacity_kwh,
          usable_battery_kwh, consumption_kwh_per_100km, connector_types,
          max_ac_power_kw, max_dc_power_kw, charging_curve_json, specs_source, specs_notes
        ) VALUES (
          CAST(:id AS uuid), :manufacturer, :model, :variant, :model_year,
          :battery_capacity_kwh, :usable_battery_kwh, :consumption_kwh_per_100km,
          CAST(:connector_types AS jsonb), :max_ac_power_kw, :max_dc_power_kw,
          CAST(:charging_curve_json AS jsonb), :specs_source, :specs_notes
        )
        ON CONFLICT (id) DO UPDATE SET
          manufacturer=EXCLUDED.manufacturer, model=EXCLUDED.model,
          variant=EXCLUDED.variant, model_year=EXCLUDED.model_year,
          battery_capacity_kwh=EXCLUDED.battery_capacity_kwh,
          usable_battery_kwh=EXCLUDED.usable_battery_kwh,
          consumption_kwh_per_100km=EXCLUDED.consumption_kwh_per_100km,
          connector_types=EXCLUDED.connector_types,
          max_ac_power_kw=EXCLUDED.max_ac_power_kw,
          max_dc_power_kw=EXCLUDED.max_dc_power_kw,
          charging_curve_json=EXCLUDED.charging_curve_json,
          specs_source=EXCLUDED.specs_source, specs_notes=EXCLUDED.specs_notes
    """)

    with engine.begin() as conn:
        # Match existing operators by slug as well as ID, preserving Render IDs
        # where its existing stations already reference those operators.
        existing_operator_rows = conn.execute(
            text("SELECT id, slug FROM operators")
        ).mappings().all()
        operator_id_by_slug = {row["slug"]: str(row["id"]) for row in existing_operator_rows}
        operator_id_by_old_id: dict[str, str] = {}
        operator_params: list[dict[str, Any]] = []
        for row in operator_rows:
            old_id = str(row["id"])
            target_id = operator_id_by_slug.get(row["slug"], old_id)
            operator_id_by_old_id[old_id] = target_id
            operator_id_by_slug[row["slug"]] = target_id
            operator_params.append({
                "id": target_id,
                "slug": clipped(row["slug"], 64),
                "name": clipped(row["name"], 120),
                "official_website": row.get("official_website"),
                "android_app_url": row.get("android_app_url"),
                "ios_app_url": row.get("ios_app_url"),
                "support_phone": clipped(row.get("support_phone"), 120),
                "support_email": clipped(row.get("support_email"), 120),
                "payment_information": row.get("payment_information"),
                "reservation_support": clipped(row.get("reservation_support") or "unknown", 64),
                "api_or_ocpi_information": row.get("api_or_ocpi_information"),
                "created_at": row.get("created_at"),
                "updated_at": row.get("updated_at"),
            })
        for batch in batches(operator_params):
            conn.execute(operator_sql, batch)
        stats["operators_upserted"] = len(operator_params)

        # Keep existing site IDs when the same source/source_id already exists.
        existing_station_rows = conn.execute(
            text("SELECT id, source, source_id FROM charging_stations")
        ).mappings().all()
        existing_station_ids = {str(row["id"]) for row in existing_station_rows}
        station_id_by_source = {
            (row["source"], row["source_id"]): str(row["id"])
            for row in existing_station_rows
            if row["source"] is not None and row["source_id"] is not None
        }
        station_id_map: dict[str, str] = {}
        station_params: list[dict[str, Any]] = []
        for row in station_rows:
            old_id = str(row["id"])
            source = clipped(row.get("source"), 120) or "Cloudflare D1"
            source_id = clipped(row.get("source_id"), 160) or old_id
            natural_key = (source, source_id)
            if old_id in existing_station_ids:
                target_id = old_id
            else:
                target_id = station_id_by_source.get(natural_key, old_id)
            station_id_map[old_id] = target_id
            existing_station_ids.add(target_id)
            station_id_by_source[natural_key] = target_id
            operator_id = row.get("operator_id")
            amenities_value = json_text(row.get("amenities_summary"), [])
            station_params.append({
                "id": target_id,
                "name": clipped(row.get("name") or "Unnamed charging site", 200),
                "operator_id": operator_id_by_old_id.get(str(operator_id)) if operator_id else None,
                "address": row.get("address") or "Address not provided",
                "city": clipped(row.get("city") or "Unknown", 100),
                "district": clipped(row.get("district") or "Unknown", 100),
                "state": clipped(row.get("state") or "Unknown", 80),
                "latitude": float(row["latitude"]),
                "longitude": float(row["longitude"]),
                "charging_type": clipped(row.get("charging_type") or "MIXED", 32),
                "opening_hours": clipped(row.get("opening_hours"), 160),
                "pricing_info": row.get("pricing_info"),
                "pricing_verified": bool(row.get("pricing_verified")),
                "amenities_summary": amenities_value,
                "official_station_url": row.get("official_station_url"),
                "phone": clipped(row.get("phone"), 64),
                "source": source,
                "source_id": source_id,
                "verification_status": clipped(row.get("verification_status") or "listed", 32),
                "confidence_score": float(row.get("confidence_score") or 0),
                "last_verified_at": row.get("last_verified_at"),
                "data_updated_at": row.get("data_updated_at"),
                "is_active": bool(row.get("is_active")),
                "created_at": row.get("created_at"),
                "updated_at": row.get("updated_at"),
            })
        for batch in batches(station_params):
            conn.execute(station_sql, batch)
        stats["stations_upserted"] = len(station_params)

        connector_params: list[dict[str, Any]] = []
        skipped_connectors = 0
        for row in connector_rows:
            mapped_station_id = station_id_map.get(str(row["station_id"]))
            if not mapped_station_id:
                skipped_connectors += 1
                continue
            connector_params.append({
                "id": str(row["id"]),
                "station_id": mapped_station_id,
                "connector_type": clipped(row.get("connector_type") or "UNKNOWN", 40),
                "current_type": clipped(row.get("current_type") or "DC", 8),
                "power_kw": row.get("power_kw"),
                "connector_count": int(row.get("connector_count") or 1),
                "operational_status": clipped(row.get("operational_status") or "unknown", 32),
                "availability_status": clipped(row.get("availability_status") or "unknown", 32),
                "availability_updated_at": row.get("availability_updated_at"),
                "created_at": row.get("created_at"),
                "updated_at": row.get("updated_at"),
            })
        for batch in batches(connector_params):
            conn.execute(connector_sql, batch)
        stats["connectors_upserted"] = len(connector_params)
        stats["connectors_skipped_missing_station"] = skipped_connectors

        # Match existing amenities by source identity to avoid duplicate rows.
        existing_amenities = conn.execute(
            text("SELECT id, source, source_id FROM amenities")
        ).mappings().all()
        amenity_ids = {str(row["id"]) for row in existing_amenities}
        amenity_natural = {
            (row["source"], row["source_id"]): str(row["id"])
            for row in existing_amenities
            if row["source"] is not None and row["source_id"] is not None
        }
        amenity_params: list[dict[str, Any]] = []
        for row in amenity_rows:
            old_id = str(row["id"])
            source = clipped(row.get("source") or "OpenStreetMap", 120)
            source_id = clipped(row.get("source_id"), 160)
            key = (source, source_id) if source_id else None
            target_id = old_id if old_id in amenity_ids else (amenity_natural.get(key, old_id) if key else old_id)
            amenity_ids.add(target_id)
            if key:
                amenity_natural[key] = target_id
            amenity_params.append({
                "id": target_id,
                "name": clipped(row.get("name") or "Unnamed amenity", 200),
                "category": clipped(row.get("category") or "other", 48),
                "address": row.get("address"),
                "city": clipped(row.get("city"), 100),
                "latitude": float(row["latitude"]),
                "longitude": float(row["longitude"]),
                "opening_hours": clipped(row.get("opening_hours"), 160),
                "rating": row.get("rating"),
                "family_friendly_tags": json_text(row.get("family_friendly_tags"), []),
                "source": source,
                "source_id": source_id,
                "created_at": row.get("created_at"),
                "updated_at": row.get("updated_at"),
            })
        for batch in batches(amenity_params):
            conn.execute(amenity_sql, batch)
        stats["amenities_upserted"] = len(amenity_params)

        # Keep Render's vehicle catalogue IDs where the same model already exists.
        existing_catalog = conn.execute(
            text("SELECT id, manufacturer, model, variant FROM ev_vehicle_catalog")
        ).mappings().all()
        catalog_id_by_key = {
            (row["manufacturer"], row["model"], row["variant"]): str(row["id"])
            for row in existing_catalog
        }
        catalog_params: list[dict[str, Any]] = []
        for row in vehicle_catalog_rows:
            key = (row["manufacturer"], row["model"], row["variant"])
            target_id = catalog_id_by_key.get(key, str(row["id"]))
            catalog_id_by_key[key] = target_id
            catalog_params.append({
                "id": target_id,
                "manufacturer": clipped(row["manufacturer"], 80),
                "model": clipped(row["model"], 80),
                "variant": clipped(row["variant"], 120),
                "model_year": int(row["model_year"]),
                "battery_capacity_kwh": row["battery_capacity_kwh"],
                "usable_battery_kwh": row["usable_battery_kwh"],
                "consumption_kwh_per_100km": row["consumption_kwh_per_100km"],
                "connector_types": json_text(row.get("connector_types"), []),
                "max_ac_power_kw": row["max_ac_power_kw"],
                "max_dc_power_kw": row["max_dc_power_kw"],
                "charging_curve_json": json_text(row.get("charging_curve_json"), None)
                    if row.get("charging_curve_json") is not None else None,
                "specs_source": clipped(row.get("specs_source") or "oem_verified", 48),
                "specs_notes": clipped(row.get("specs_notes"), 240),
            })
        for batch in batches(catalog_params):
            conn.execute(catalog_sql, batch)
        stats["vehicle_catalog_upserted"] = len(catalog_params)

    sqlite_db.close()
    return stats


if __name__ == "__main__":
    try:
        result = import_snapshot()
        if result:
            print("Cloudflare snapshot import completed:", json.dumps(result, sort_keys=True))
    except Exception as exc:
        # Fail the deploy rather than silently coming up with a partially imported
        # catalogue. The existing Render instance remains the rollback target.
        print("Cloudflare snapshot import failed:", type(exc).__name__, file=sys.stderr)
        raise
