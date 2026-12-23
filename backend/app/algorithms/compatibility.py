from dataclasses import dataclass

from app.models.station import ChargingConnector, ChargingStation
from app.models.vehicle import Vehicle


# Match the current Cloudflare trip-planner policy: only high-power car DC
# plugs are eligible. Unknown/estimated power and slow AC plugs are excluded.
CAR_FAST_CONNECTOR_TYPES = frozenset({"CCS2", "CHADEMO"})
MIN_CAR_CHARGER_POWER_KW = 20.0


@dataclass
class CompatibleConnectorMatch:
    connector: ChargingConnector
    rated_power_kw: float
    effective_power_kw: float
    power_estimated: bool


def match_best_connector(
    vehicle: Vehicle,
    station: ChargingStation,
    *,
    prefer_fast_dc: bool = True,
) -> CompatibleConnectorMatch | None:
    """Return the best compatible CCS2/CHAdeMO car charger rated at least 20 kW."""
    if not station.is_active or station.verification_status == "temporarily_unavailable":
        return None

    vehicle_connectors = {c.strip().upper() for c in (vehicle.connector_types or [])}
    best: CompatibleConnectorMatch | None = None

    for conn in station.connectors:
        if getattr(station, "audit_verdict", None) is not None and conn.power_semantics != "per_connector":
            continue
        c_type = conn.connector_type.strip().upper()
        if c_type not in CAR_FAST_CONNECTOR_TYPES or c_type not in vehicle_connectors:
            continue
        if conn.power_kw is None or float(conn.power_kw) < MIN_CAR_CHARGER_POWER_KW:
            continue
        if conn.operational_status in {"out_of_service", "maintenance"}:
            continue
        if conn.availability_status == "unavailable":
            continue

        veh_cap = float(vehicle.max_dc_power_kw)
        if veh_cap <= 0:
            continue

        rated_kw = float(conn.power_kw)
        eff_kw = min(rated_kw, veh_cap)
        score = eff_kw + (500.0 if prefer_fast_dc else 0.0)
        if best is None:
            best = CompatibleConnectorMatch(conn, rated_kw, eff_kw, False)
        else:
            best_score = best.effective_power_kw + (500.0 if prefer_fast_dc else 0.0)
            if score > best_score:
                best = CompatibleConnectorMatch(conn, rated_kw, eff_kw, False)

    return best
