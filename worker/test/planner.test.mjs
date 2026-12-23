import { test } from "node:test";
import assert from "node:assert/strict";
import { planTrip } from "../src/planner.ts";
import {
  isOpen24Hours, plannedDepartureSoc, tinyTopUpPenaltyMin, verificationPercent,
} from "../src/lib.ts";

// Synthetic station chains along the straight origin->destination line.
// OSRM/elevation point at a dead port -> deterministic corridor fallback
// (straight-line x1.28), so tests are offline and reproducible.
const vehicle = {
  connector_types: ["CCS2", "TYPE_2"], max_ac_power_kw: 7.2, max_dc_power_kw: 60,
  usable_battery_kwh: 42.5, consumption_kwh_per_100km: 13.5, charging_curve_json: null,
};
const hav = (a, b, c, d) => {
  const r = 6371, p = Math.PI / 180;
  const h = Math.sin((c - a) * p / 2) ** 2 +
    Math.cos(a * p) * Math.cos(c * p) * Math.sin((d - b) * p / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};
function chain(o, d, spacingKm = 55, status = "operational_status_verified") {
  const total = hav(o[0], o[1], d[0], d[1]);
  const n = Math.max(1, Math.floor(total / spacingKm));
  return Array.from({ length: Math.max(0, n - 1) }, (_, k) => {
    const i = k + 1, t = i / n;
    return {
      id: `s${i}`, name: `Chain-${Math.round(t * total)}km`, city: "Synthetic",
      district: "Synthetic", state: "Synthetic",
      latitude: o[0] + t * (d[0] - o[0]) + (i % 2 ? 0.008 : -0.008),
      longitude: o[1] + t * (d[1] - o[1]) + (i % 2 ? -0.006 : 0.006),
      verification_status: status, confidence_score: 0.9, opening_hours: "24x7",
      operator: null,
      connectors: [{ id: `c${i}`, connector_type: "CCS2", current_type: "DC",
        power_kw: 60, operational_status: "operational", availability_status: "unknown" }],
    };
  });
}
const plan = (o, d, startSoc, stations, extra = {}) => planTrip({
  originName: "Origin", originLat: o[0], originLon: o[1],
  destinationName: "Dest", destinationLat: d[0], destinationLon: d[1],
  startSoc, targetSoc: 20, reserveSoc: 12, maxStops: null, maxDetourKm: 12,
  preferFastDc: true, preferredAmenities: [], includeUnverified: false, ...extra,
}, vehicle, stations, [], { osrmBase: "http://127.0.0.1:9", elevationUrl: "http://127.0.0.1:9/e" });

function assertSane(p, label) {
  assert.equal(p.feasible, true, `${label}: ${p.failureReason}`);
  assert.ok(p.arrivalSoc >= 15 && p.arrivalSoc <= 32,
    `${label}: arrival SOC ${p.arrivalSoc} outside 15-32`);
  p.stops.forEach((s, i) => {
    const added = s.departureSoc - s.arrivalSoc;
    const isFinal = i === p.stops.length - 1;
    // Intermediate stops must be useful charges; the final stop may add
    // less only because the last leg needs less, but never a ~10% splash
    // when alternatives exist in these dense chains.
    assert.ok(added >= (isFinal ? 20 : 28),
      `${label} stop ${i + 1}: tiny top-up +${added.toFixed(1)}% SOC`);
    assert.ok(s.chargeMinutes >= 14,
      `${label} stop ${i + 1}: only ${s.chargeMinutes}min charge`);
    assert.ok(s.arrivalSoc >= 12, `${label} stop ${i + 1}: arrival ${s.arrivalSoc}% < reserve`);
  });
}

test("Bengaluru-Delhi long haul: feasible, no tiny top-ups", async () => {
  const o = [12.9716, 77.5946], d = [28.6139, 77.2090];
  const p = await plan(o, d, 90, chain(o, d));
  assertSane(p, "BLR-DEL");
  assert.ok(p.stops.length >= 8 && p.stops.length <= 16, `stops=${p.stops.length}`);
});

test("Mysuru-Mangaluru: one useful stop", async () => {
  const o = [12.2958, 76.6394], d = [12.9141, 74.8560];
  const p = await plan(o, d, 80, chain(o, d));
  assertSane(p, "MYS-MLR");
  assert.equal(p.stops.length, 1);
});

test("Mumbai-Pune: direct at 70% start", async () => {
  const o = [19.0760, 72.8777], d = [18.5204, 73.8567];
  const p = await plan(o, d, 70, chain(o, d));
  assertSane(p, "MUM-PNQ");
  assert.equal(p.stops.length, 0);
});

test("Delhi-Jaipur: one useful stop, arrival ~20%", async () => {
  const o = [28.6139, 77.2090], d = [26.9124, 75.7873];
  const p = await plan(o, d, 80, chain(o, d));
  assertSane(p, "DEL-JAI");
  assert.equal(p.stops.length, 1);
});

test("tiny-top-up trap: dense chain picks a later, bigger charge", async () => {
  // Start 45% Bengaluru->Mysuru needs ~+27% total; it must be taken as one
  // useful charge, not split into ~+10% splashes at successive stations.
  const o = [12.9716, 77.5946], d = [12.2958, 76.6394];
  const p = await plan(o, d, 45, chain(o, d, 40));
  assertSane(p, "trap");
});

test("verified station beats faster listed station at same spot", async () => {
  const o = [28.6139, 77.2090], d = [26.9124, 75.7873];
  const mid = [(o[0] + d[0]) / 2, (o[1] + d[1]) / 2];
  const mk = (id, name, status, kw, conf) => ({
    id, name, city: "X", district: "X", state: "X",
    latitude: mid[0], longitude: mid[1], verification_status: status,
    confidence_score: conf, opening_hours: null, operator: null,
    connectors: [{ id: `${id}c`, connector_type: "CCS2", current_type: "DC",
      power_kw: kw, operational_status: "operational", availability_status: "unknown" }],
  });
  const p = await plan(o, d, 80, [
    mk("listed", "ListedFast", "listed", 120, 0.55),
    mk("verified", "VerifiedSlow", "operational_status_verified", 30, 0.9),
  ], { includeUnverified: true });
  assert.equal(p.feasible, true);
  assert.equal(p.stops[0].station.name, "VerifiedSlow");
});

test("verification percent ceilings: unverified stays low", () => {
  assert.equal(verificationPercent("listed", 0.99), 78);
  assert.equal(verificationPercent("unknown_or_stale", 0.99), 35);
  assert.equal(verificationPercent("operational_status_verified", 0.9), 90);
  assert.equal(verificationPercent("live_availability_confirmed", null), 95);
  assert.equal(verificationPercent("location_verified", 85), 80); // 0-100 imports
});

test("24h only from explicit opening_hours", () => {
  assert.equal(isOpen24Hours("24x7"), true);
  assert.equal(isOpen24Hours("Mo-Su 00:00-24:00"), true);
  assert.equal(isOpen24Hours("Open 24 hours"), true);
  assert.equal(isOpen24Hours("06:00-23:00"), false);
  assert.equal(isOpen24Hours("09:00-24:00"), false);
  assert.equal(isOpen24Hours(null), false);
  assert.equal(isOpen24Hours(""), false);
});

test("stop economics helpers", () => {
  assert.ok(plannedDepartureSoc(30, 50) >= 80);
  assert.ok(plannedDepartureSoc(60, 70) >= 88); // arrival + 28
  assert.ok(plannedDepartureSoc(20, 94) <= 95);
  assert.equal(tinyTopUpPenaltyMin(30, 65), 0);
  assert.ok(tinyTopUpPenaltyMin(60, 70) > 40); // +10% splash
  assert.ok(tinyTopUpPenaltyMin(70, 70) >= 200); // zero-charge stop
});


test("audited planner excludes unverified, private and aggregate-power stations", async () => {
  const o = [28.6139, 77.2090], d = [26.9124, 75.7873];
  const mid = [(o[0] + d[0]) / 2, (o[1] + d[1]) / 2];
  const mk = (id, auditVerdict, access, plannerEligible, navEligible, powerSemantics) => ({
    id, name: id, city: "X", district: "X", state: "X",
    latitude: mid[0], longitude: mid[1],
    verification_status: "operational_status_verified",
    confidence_score: 0.99, opening_hours: null, operator: null,
    audit_verdict: auditVerdict, access_level: access,
    planner_eligible: plannerEligible, navigation_eligible: navEligible,
    is_active: true,
    connectors: [{
      id: id + "c", connector_type: "CCS2", current_type: "DC",
      power_kw: 120, power_semantics: powerSemantics,
      operational_status: "operational", availability_status: "unknown",
    }],
  });
  const trusted = mk("trusted", "confirmed_operational", "public", true, true, "per_connector");
  trusted.verification_status = "listed"; // the audit verdict must supersede stale legacy status
  const p = await plan(o, d, 80, [
    mk("not-found", "not_found", "public", false, false, "per_connector"),
    mk("private", "confirmed_operational", "private", true, true, "per_connector"),
    mk("aggregate-power", "confirmed_operational", "public", true, true, "aggregate"),
    trusted,
  ], { includeUnverified: true });
  assert.equal(p.feasible, true);
  assert.equal(p.stops[0].station.id, "trusted");
});
