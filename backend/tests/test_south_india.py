from unittest.mock import AsyncMock, patch

from app.integrations.elevation import ElevationSampleResult
from app.integrations.osrm import RouteGeometryResult
from app.models.station import ChargingStation
from app.utils.south_india_geo import infer_south_india_location, is_inside_south_india
from tests.conftest import make_token


def test_south_india_geo_inference_and_bounds():
    city_tn, dist_tn, st_tn = infer_south_india_location(13.0827, 80.2707)
    assert st_tn == "Tamil Nadu"
    assert dist_tn == "Chennai"

    city_kl, dist_kl, st_kl = infer_south_india_location(9.9628, 76.2944)
    assert st_kl == "Kerala"
    assert dist_kl == "Ernakulam"

    city_ts, dist_ts, st_ts = infer_south_india_location(17.3850, 78.4867)
    assert st_ts == "Telangana"

    city_ap, dist_ap, st_ap = infer_south_india_location(17.6868, 83.2185)
    assert st_ap == "Andhra Pradesh"

    city_py, dist_py, st_py = infer_south_india_location(11.9341, 79.8080)
    assert st_py == "Puducherry"

    # Reject Panaji (Goa) and Mumbai (Maharashtra)
    assert is_inside_south_india(15.4909, 73.8278) is False
    assert is_inside_south_india(19.0760, 72.8777) is False
    assert is_inside_south_india(8.0950, 77.5492) is True  # Kanyakumari


def test_south_india_stations_state_filter_regions_and_analytics(client):
    regions_resp = client.get("/api/v1/stations/regions")
    assert regions_resp.status_code == 200
    regions = regions_resp.json()
    for st in ("Karnataka", "Tamil Nadu", "Kerala", "Andhra Pradesh", "Telangana", "Puducherry"):
        assert st in regions["states"]
        assert regions["counts_by_state"][st] >= 4

    kl_resp = client.get("/api/v1/stations?state=Kerala&page_size=100")
    assert kl_resp.status_code == 200
    kl_data = kl_resp.json()
    assert kl_data["total"] >= 30
    assert all(s["state"] == "Kerala" for s in kl_data["items"])

    tn_cbe = client.get("/api/v1/stations?state=Tamil%20Nadu&district=Coimbatore")
    assert tn_cbe.status_code == 200
    assert tn_cbe.json()["total"] >= 3

    ov_resp = client.get("/api/v1/analytics/overview")
    assert ov_resp.status_code == 200
    ov = ov_resp.json()
    assert ov["total_stations"] >= 280
    assert len(ov["stations_by_state"]) == 6
    assert "south_india_ev_benchmark" in ov


def test_interstate_bengaluru_to_chennai_trip_plan(client, db_session, cleanup_test_users):
    uid = "test-uid-si-interstate-01"
    cleanup_test_users.append(uid)
    tok = make_token(uid, "si@chargewise.in")

    # Test-only fixture: seed stations are explicitly marked as public,
    # operational and power-verified so this route test exercises the planner.
    for station in db_session.query(ChargingStation).filter(ChargingStation.is_active.is_(True)).all():
        if station.verification_status == "operational_status_verified":
            station.audit_verdict = "confirmed_operational"
            station.access_level = "public"
            station.planner_eligible = True
            station.navigation_eligible = True
            for connector in station.connectors:
                connector.power_semantics = "per_connector"
    db_session.commit()

    nh48_route = RouteGeometryResult(
        distance_km=346.0,
        duration_minutes=360,
        coordinates=[
            (12.9768, 77.5901),  # Bengaluru
            (12.7280, 77.8271),  # Hosur
            (12.5080, 78.2225),  # Krishnagiri
            (12.9215, 79.1316),  # Vellore
            (12.8361, 79.7067),  # Kanchipuram
            (13.0721, 80.2019),  # Chennai
        ],
        geojson={
            "type": "Feature",
            "geometry": {
                "type": "LineString",
                "coordinates": [
                    [77.5901, 12.9768],
                    [77.8271, 12.7280],
                    [78.2225, 12.5080],
                    [79.1316, 12.9215],
                    [79.7067, 12.8361],
                    [80.2019, 13.0721],
                ],
            },
        },
        routing_source="corridor_fallback",
    )
    elev = ElevationSampleResult([920.0, 880.0, 490.0, 220.0, 85.0, 14.0], True)

    with patch("app.core.dependencies.verify_firebase_id_token", return_value=tok):
        veh_resp = client.post(
            "/api/v1/vehicles",
            headers={"Authorization": "Bearer t"},
            json={
                "nickname": "Highway Tiago",
                "manufacturer": "Tata",
                "model": "Tiago.ev",
                "variant": "Long Range 24 kWh",
                "model_year": 2024,
                "battery_capacity_kwh": 24.0,
                "usable_battery_kwh": 22.5,
                "consumption_kwh_per_100km": 12.0,
                "connector_types": ["CCS2", "TYPE_2"],
                "max_ac_power_kw": 7.2,
                "max_dc_power_kw": 30.0,
            },
        )
        assert veh_resp.status_code == 201
        veh_id = veh_resp.json()["id"]

        with (
            patch("app.services.trip_service.fetch_driving_route", AsyncMock(return_value=nh48_route)),
            patch("app.services.trip_service.fetch_route_elevations", AsyncMock(return_value=elev)),
        ):
            plan = client.post(
                "/api/v1/trips/plan",
                headers={"Authorization": "Bearer t"},
                json={
                    "vehicle_id": veh_id,
                    "origin_name": "Bengaluru",
                    "origin_lat": 12.9768,
                    "origin_lon": 77.5901,
                    "destination_name": "Chennai",
                    "destination_lat": 13.0721,
                    "destination_lon": 80.2019,
                    "start_soc_pct": 85.0,
                    "target_arrival_soc_pct": 25.0,
                    "reserve_soc_pct": 12.0,
                    "prefer_fast_dc": True,
                    "save_trip": False,
                },
            )
    assert plan.status_code == 200
    body = plan.json()
    assert body["feasible"] is True
    assert len(body["stops"]) >= 1
    assert body["arrival_soc_pct"] >= 25.0
