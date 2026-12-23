from types import SimpleNamespace

from app.algorithms.compatibility import match_best_connector
from app.utils.geo import google_maps_nav_url
from app.services.station_service import (
    _station_is_verified,
    _station_navigation_eligible,
    _station_planner_eligible,
    _station_trust_note,
    _station_verification_percent,
)


def station(**overrides):
    values = {
        "audit_verdict": "pending",
        "planner_eligible": False,
        "navigation_eligible": False,
        "access_level": "unknown",
        "is_active": True,
        "verification_status": "operational_status_verified",
        "confidence_score": 0.99,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_pending_audit_overrides_stale_verified_badge():
    item = station()
    assert _station_is_verified(item) is False
    assert _station_planner_eligible(item) is False
    assert _station_navigation_eligible(item) is False
    assert _station_verification_percent(item) == 0
    assert "audit is pending" in _station_trust_note(item).lower()


def test_location_only_is_not_operationally_verified_or_plannable():
    item = station(
        audit_verdict="confirmed_location_only",
        navigation_eligible=True,
        access_level="public",
    )
    assert _station_is_verified(item) is False
    assert _station_planner_eligible(item) is False
    assert _station_navigation_eligible(item) is True
    assert _station_verification_percent(item) <= 70

    unknown_access = station(
        audit_verdict="confirmed_location_only", navigation_eligible=True, access_level="unknown"
    )
    assert _station_navigation_eligible(unknown_access) is False


def test_only_public_confirmed_operational_can_be_planned():
    item = station(
        audit_verdict="confirmed_operational",
        planner_eligible=True,
        navigation_eligible=True,
        access_level="public",
    )
    assert _station_is_verified(item) is True
    assert _station_planner_eligible(item) is True
    assert _station_navigation_eligible(item) is True

    private = station(
        audit_verdict="confirmed_operational",
        planner_eligible=True,
        navigation_eligible=True,
        access_level="private",
    )
    assert _station_planner_eligible(private) is False
    assert _station_navigation_eligible(private) is False


def test_audited_connector_requires_per_connector_power_semantics():
    vehicle = SimpleNamespace(connector_types=["CCS2"], max_dc_power_kw=60)
    unknown_power = SimpleNamespace(
        connector_type="CCS2", power_kw=60, power_semantics="unknown",
        operational_status="operational", availability_status="unknown",
    )
    per_connector = SimpleNamespace(
        connector_type="CCS2", power_kw=60, power_semantics="per_connector",
        operational_status="operational", availability_status="unknown",
    )
    item = station(
        audit_verdict="confirmed_operational",
        planner_eligible=True,
        navigation_eligible=True,
        access_level="public",
        connectors=[unknown_power],
    )
    assert match_best_connector(vehicle, item) is None

    item.connectors = [per_connector]
    assert match_best_connector(vehicle, item) is not None


def test_navigation_uses_station_name_address_and_place_id():
    url = google_maps_nav_url(
        12.3, 76.6, "Zeon Charging", "Mysuru Ring Road", "ChIJ-test"
    )
    assert "destination=Zeon+Charging%2C+Mysuru+Ring+Road" in url
    assert "destination_place_id=ChIJ-test" in url
