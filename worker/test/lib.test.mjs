import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestConnector, canNavigateToStation, canPlanWithStation, chargingMinutes,
  dedupeDecision, haversineKm, legEnergyKwh, navUrl, normalizeOperatorName,
  sequenceRatio, stationIsVerified, stationTrustNote,
} from "../src/lib.ts";

test("haversine Mysuru -> Mangaluru ~170km straight line", () => {
  const d = haversineKm(12.2958, 76.6394, 12.9141, 74.856);
  assert.ok(d > 180 && d < 220, `got ${d}`);
});

test("leg energy flat vs climb vs regen", () => {
  const flat = legEnergyKwh({ distanceKm: 100, consumptionKwhPer100km: 15 });
  assert.equal(flat, 15);
  const climb = legEnergyKwh({ distanceKm: 100, consumptionKwhPer100km: 15, elevationGainM: 1000 });
  assert.ok(climb > flat);
  const regen = legEnergyKwh({ distanceKm: 100, consumptionKwhPer100km: 15, elevationLossM: 1000 });
  assert.ok(regen < flat && regen >= flat * 0.55);
});

test("charging taper: 20->80% at 60kW on 42.5kWh", () => {
  const { minutes, energyKwh } = chargingMinutes({
    usableKwh: 42.5, fromSoc: 20, toSoc: 80, peakKw: 60,
  });
  assert.equal(energyKwh, 25.5);
  assert.ok(minutes > 25 && minutes < 45, `got ${minutes}`);
  assert.equal(chargingMinutes({ usableKwh: 42.5, fromSoc: 80, toSoc: 80, peakKw: 60 }).minutes, 0);
});

test("best connector prefers DC and caps at vehicle max", () => {
  const vehicle = {
    connector_types: ["CCS2", "TYPE_2"], max_ac_power_kw: 7.2, max_dc_power_kw: 60,
    usable_battery_kwh: 42.5, consumption_kwh_per_100km: 13.5, charging_curve_json: null,
  };
  const best = bestConnector([
    { id: "1", connector_type: "TYPE_2", current_type: "AC", power_kw: 22, operational_status: "operational", availability_status: "unknown" },
    { id: "2", connector_type: "CCS2", current_type: "DC", power_kw: 120, operational_status: "operational", availability_status: "unknown" },
    { id: "3", connector_type: "CCS2", current_type: "DC", power_kw: 240, operational_status: "out_of_service", availability_status: "unknown" },
  ], vehicle, true);
  assert.equal(best.connector.id, "2");
  assert.equal(best.effectiveKw, 60);
});

test("operator normalization", () => {
  assert.equal(normalizeOperatorName("Tata Power EZ Charge"), "tata-power");
  assert.equal(normalizeOperatorName("Jio-bp pulse"), "jio-bp");
  assert.equal(normalizeOperatorName(null), "");
});

test("sequence ratio sanity", () => {
  assert.equal(sequenceRatio("zeon mysuru", "zeon mysuru"), 1);
  assert.ok(sequenceRatio("zeon mysuru", "zeon mysore") > 0.8);
  assert.ok(sequenceRatio("zeon", "statiq") < 0.5);
});

test("dedupe matched / pending / new thresholds", () => {
  const cand = [{
    id: "s1", name: "Zeon Charging Mall of Mysore", address: "Mall of Mysore, Mysuru",
    latitude: 12.2978, longitude: 76.6646, operator_slug: "zeon",
  }];
  const matched = dedupeDecision(
    { name: "Zeon Charging — Mall of Mysore", operatorName: "Zeon", address: "Mall of Mysore, Mysuru", latitude: 12.2979, longitude: 76.6647 },
    cand,
  );
  assert.equal(matched.status, "matched");
  const far = dedupeDecision(
    { name: "Statiq Highway", operatorName: "Statiq", address: "NH 275", latitude: 12.5, longitude: 76.9 },
    cand,
  );
  assert.equal(far.status, "new_station");
});

test("planner guardrail: only CCS2/CHAdeMO >=20kW are car stops", () => {
  const vehicle = {
    connector_types: ["CCS2", "CHADEMO", "TYPE_2", "BHARAT_DC_001"],
    max_ac_power_kw: 7.2, max_dc_power_kw: 60,
    usable_battery_kwh: 42.5, consumption_kwh_per_100km: 13.5, charging_curve_json: null,
  };
  const mk = (id, type, kw) => ({ id, connector_type: type, current_type: "DC",
    power_kw: kw, operational_status: "operational", availability_status: "unknown" });
  assert.equal(bestConnector([mk("a", "TYPE_2", 22)], vehicle, true), null);
  assert.equal(bestConnector([mk("b", "CCS2", 7.4)], vehicle, true), null);
  assert.equal(bestConnector([mk("c", "CCS2", null)], vehicle, true), null);
  assert.equal(bestConnector([mk("d", "BHARAT_DC_001", 15)], vehicle, true), null);
  assert.equal(bestConnector([mk("e", "CHADEMO", 25)], vehicle, true).connector.id, "e");
});


test("audit verdicts fail closed for planning and navigation", () => {
  const pending = {
    audit_verdict: "pending", planner_eligible: false,
    navigation_eligible: false, access_level: "unknown", is_active: true,
    verification_status: "operational_status_verified", confidence_score: 0.99,
  };
  assert.equal(canPlanWithStation(pending), false);
  assert.equal(canNavigateToStation(pending), false);
  assert.equal(stationIsVerified(pending), false);
  assert.match(stationTrustNote(pending), /audit is pending/i);

  const locationOnly = {
    ...pending, audit_verdict: "confirmed_location_only",
    navigation_eligible: true, access_level: "public",
  };
  assert.equal(canPlanWithStation(locationOnly), false);
  assert.equal(canNavigateToStation(locationOnly), true);
  assert.equal(stationIsVerified(locationOnly), false);

  const plausible = { ...locationOnly, audit_verdict: "plausible_listed" };
  assert.equal(canNavigateToStation(plausible), false);
  assert.equal(canNavigateToStation({ ...locationOnly, access_level: "unknown" }), false);

  const operational = {
    ...locationOnly, audit_verdict: "confirmed_operational",
    planner_eligible: true,
  };
  assert.equal(canPlanWithStation(operational), true);
  assert.equal(canNavigateToStation(operational), true);
  assert.equal(stationIsVerified(operational), true);

  const navBlocked = { ...operational, navigation_eligible: false };
  assert.equal(canPlanWithStation(navBlocked), false);

  const privateStation = {
    ...operational, access_level: "private",
  };
  assert.equal(canPlanWithStation(privateStation), false);
  assert.equal(canNavigateToStation(privateStation), false);

  const contradicted = {
    ...operational, audit_verdict: "contradicted_field",
  };
  assert.equal(canPlanWithStation(contradicted), false);
  assert.equal(canNavigateToStation(contradicted), false);
});

test("legacy D1 station records keep pre-audit behavior", () => {
  const legacy = { verification_status: "operational_status_verified" };
  assert.equal(canPlanWithStation(legacy), true);
  assert.equal(canNavigateToStation(legacy), true);
  assert.equal(stationIsVerified(legacy), true);
});


test("station navigation prefers named address and Google Place ID", () => {
  const url = new URL(navUrl(12.3, 76.6, "Zeon Charging", "Mysuru Ring Road", "ChIJ-test"));
  assert.equal(url.searchParams.get("destination"), "Zeon Charging, Mysuru Ring Road");
  assert.equal(url.searchParams.get("destination_place_id"), "ChIJ-test");
});
