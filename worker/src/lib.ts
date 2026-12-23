// Pure logic ported from backend/app (algorithms, utils, deduplication).
// No Workers APIs here so it can be unit-tested with plain Node.

export const round = (n: number, dp = 2): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371.0088;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dPhi = ((lat2 - lat1) * Math.PI) / 180;
  const dLambda = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const navUrl = (
  lat: number, lon: number, name?: string | null, address?: string | null, placeId?: string | null,
): string => {
  const destination = [name, address].map((v) => (v ?? "").trim()).filter(Boolean).join(", ") ||
    `${lat.toFixed(6)},${lon.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", destination });
  if (placeId?.trim()) params.set("destination_place_id", placeId.trim());
  return `https://www.google.com/maps/dir/?${params.toString()}`;
};

export function trustNote(status: string): string {
  switch (status) {
    case "live_availability_confirmed":
      return "Live connector status received from an integrated feed.";
    case "operational_status_verified":
      return "Location and connector specs verified from operator disclosures; live slot occupancy requires checking the operator app.";
    case "location_verified":
      return "Coordinates and site verified; live charger occupancy is unknown.";
    case "temporarily_unavailable":
      return "Marked temporarily unavailable; verify in operator app before routing.";
    case "unknown_or_stale":
      return "Data may be outdated or incomplete; verify via official operator app or support phone.";
    default:
      return "Listed from open registry; operator verification pending and live availability unknown.";
  }
}

// --- energy.py ---
export function legEnergyKwh(opts: {
  distanceKm: number;
  consumptionKwhPer100km: number;
  elevationGainM?: number;
  elevationLossM?: number;
  vehicleMassKg?: number;
}): number {
  const mass = opts.vehicleMassKg ?? 1900;
  const base = opts.distanceKm * (opts.consumptionKwhPer100km / 100);
  const climb = (mass * 9.81 * Math.max(0, opts.elevationGainM ?? 0)) / (3_600_000 * 0.85);
  const regen = ((mass * 9.81 * Math.max(0, opts.elevationLossM ?? 0)) / 3_600_000) * 0.45;
  return round(Math.max(base * 0.55, base + climb - regen), 3);
}

export interface CurvePoint { soc_pct: number; power_kw: number }

function curvePowerAtSoc(soc: number, peakKw: number, curve: CurvePoint[] | null): number {
  if (curve?.length) {
    const pts = curve
      .filter((p) => typeof p?.soc_pct === "number" && typeof p?.power_kw === "number")
      .map((p) => [p.soc_pct, p.power_kw] as const)
      .sort((a, b) => a[0] - b[0]);
    if (pts.length) {
      if (soc <= pts[0][0]) return Math.min(peakKw, pts[0][1]);
      if (soc >= pts[pts.length - 1][0]) return Math.min(peakKw, pts[pts.length - 1][1]);
      for (let i = 0; i < pts.length - 1; i++) {
        const [s0, p0] = pts[i];
        const [s1, p1] = pts[i + 1];
        if (s0 <= soc && soc <= s1 && s1 > s0) return Math.min(peakKw, p0 + ((soc - s0) / (s1 - s0)) * (p1 - p0));
      }
    }
  }
  // Realistic CCCV taper: near-peak to ~50%, gentle roll-off to the 80%
  // sweet spot, then a steep taper so charging past ~85% is rarely worth it.
  if (soc < 50) return peakKw * 0.96;
  if (soc < 70) return peakKw * 0.78;
  if (soc < 80) return peakKw * 0.58;
  if (soc < 90) return peakKw * 0.32;
  if (soc < 95) return peakKw * 0.18;
  return peakKw * 0.10;
}

export function chargingMinutes(opts: {
  usableKwh: number;
  fromSoc: number;
  toSoc: number;
  peakKw: number;
  curve?: CurvePoint[] | null;
}): { minutes: number; energyKwh: number } {
  const { usableKwh, fromSoc, toSoc, peakKw } = opts;
  if (toSoc <= fromSoc || peakKw <= 0) return { minutes: 0, energyKwh: 0 };
  const delta = toSoc - fromSoc;
  const steps = Math.max(1, Math.round(delta / 2));
  const stepPct = delta / steps;
  const stepKwh = usableKwh * (stepPct / 100);
  let hours = 0;
  for (let i = 0; i < steps; i++) {
    const mid = fromSoc + (i + 0.5) * stepPct;
    const p = Math.max(1.5, curvePowerAtSoc(mid, peakKw, opts.curve ?? null));
    hours += stepKwh / 0.92 / p;
  }
  return {
    minutes: Math.round(hours * 60) + 4,
    energyKwh: round(usableKwh * (delta / 100), 2),
  };
}

// --- compatibility.py ---
export interface ConnectorLike {
  id: string;
  connector_type: string;
  current_type: string;
  power_kw: number | null;
  operational_status: string;
  availability_status: string;
  power_semantics?: string | null;
}
export interface VehicleLike {
  connector_types: string[];
  max_ac_power_kw: number;
  max_dc_power_kw: number;
  usable_battery_kwh: number;
  consumption_kwh_per_100km: number;
  charging_curve_json: CurvePoint[] | null;
}

const DC_TYPES = new Set(["CCS2", "CHADEMO", "BHARAT_DC_001"]);

export function bestConnector(
  connectors: ConnectorLike[],
  vehicle: VehicleLike,
  preferFastDc: boolean,
): { connector: ConnectorLike; effectiveKw: number; isDc: boolean } | null {
  const wanted = new Set(vehicle.connector_types.map((t) => t.toUpperCase()));
  let best: { connector: ConnectorLike; effectiveKw: number; isDc: boolean; score: number } | null = null;
  for (const c of connectors) {
    // Car planner guardrail (cleanup 2026-12-19): only CCS2/CHAdeMO at
    // >=20 kW count as usable trip stops. Low-power AC/LEV points, Bharat
    // DC and unknown-power rows stay discoverable in the explorer but must
    // never be planned as car charging stops.
    const type = c.connector_type.toUpperCase();
    if (type !== "CCS2" && type !== "CHADEMO") continue;
    if (c.power_kw == null || c.power_kw < 20) continue;
    if (!wanted.has(type)) continue;
    if (c.operational_status === "out_of_service" || c.operational_status === "maintenance") continue;
    if (c.availability_status === "unavailable") continue;
    const isDc = c.current_type === "DC" || DC_TYPES.has(c.connector_type.toUpperCase());
    const rated = c.power_kw ?? (isDc ? 25 : 7.2);
    const effectiveKw = Math.min(rated, isDc ? vehicle.max_dc_power_kw : vehicle.max_ac_power_kw);
    if (effectiveKw <= 0) continue;
    const score = effectiveKw + (preferFastDc && isDc ? 500 : 0);
    if (!best || score > best.score) best = { connector: c, effectiveKw, isDc, score };
  }
  return best ? { connector: best.connector, effectiveKw: best.effectiveKw, isDc: best.isDc } : null;
}

// --- deduplication.py ---
const OPERATOR_RULES: Array<[string[], string]> = [
  [["tata"], "tata-power"], [["zeon"], "zeon"], [["statiq"], "statiq"],
  [["chargezone", "charge zone"], "chargezone"], [["jio", "pulse"], "jio-bp"],
  [["bescom", "mithra"], "bescom"], [["ather"], "ather"],
  [["glida", "fortum"], "glida"], [["bpcl", "bharat petroleum"], "bpcl"],
  [["hpcl", "hindustan petroleum"], "hpcl"], [["kazam"], "kazam"],
  [["relux"], "relux"], [["eesl"], "eesl"], [["shell"], "shell"],
  [["ola"], "ola"], [["iocl", "indian oil", "indianoil"], "iocl"],
  [["sunfuel", "sun fuel"], "sunfuel"], [["go ec", "goec", "go-ec"], "go-ec"],
  [["chargemod", "charge mod"], "chargemod"], [["kseb", "kerala state electricity"], "kseb"],
  [["tgredco"], "tgredco"], [["nredcap"], "nredcap"], [["plugzmart"], "plugzmart"],
  [["tucker"], "tucker"], [["thunderplus", "thunder plus"], "thunderplus"],
  [["bolt"], "bolt-earth"], [["tangedco"], "tangedco"], [["kptcl"], "kptcl"],
];

export function normalizeOperatorName(value: string | null | undefined): string {
  const txt = (value ?? "").toLowerCase().trim();
  if (!txt) return "";
  for (const [needles, slug] of OPERATOR_RULES) {
    if (needles.some((n) => txt.includes(n))) return slug;
  }
  return txt.replace(/[^a-z0-9]+/g, " ").trim();
}

const STOPWORDS = new Set(["ev", "charging", "station", "charger", "point", "pvt", "ltd", "india", "network"]);

export function normalizeText(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w))
    .join(" ");
}

/** Approximation of difflib.SequenceMatcher.ratio() via longest-common-subsequence blocks. */
export function sequenceRatio(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  // LCS length via DP on the shorter string; ratio = 2*M/(len a + len b)
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let prev = new Array(short.length + 1).fill(0);
  for (let i = 1; i <= long.length; i++) {
    const cur = new Array(short.length + 1).fill(0);
    for (let j = 1; j <= short.length; j++) {
      cur[j] = long[i - 1] === short[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    prev = cur;
  }
  return (2 * prev[short.length]) / (a.length + b.length);
}

export interface DedupeCandidate {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  operator_slug: string | null;
}

export function scoreDedupe(
  input: { name: string; operatorName: string | null; address: string; latitude: number; longitude: number },
  cand: DedupeCandidate,
): { score: number; breakdown: Record<string, number> } {
  const distanceM = haversineKm(input.latitude, input.longitude, cand.latitude, cand.longitude) * 1000;
  const proximity = Math.max(0, 1 - distanceM / 250);
  const inOp = normalizeOperatorName(input.operatorName);
  const candOp = normalizeOperatorName(cand.operator_slug);
  const operator = !inOp || !candOp ? 0.25 : inOp === candOp ? 1 : 0;
  const name = sequenceRatio(normalizeText(input.name), normalizeText(cand.name));
  const aTokens = new Set(normalizeText(input.address).split(" ").filter(Boolean));
  const bTokens = new Set(normalizeText(cand.address).split(" ").filter(Boolean));
  const inter = [...aTokens].filter((t) => bTokens.has(t)).length;
  const union = new Set([...aTokens, ...bTokens]).size;
  const address = union ? inter / union : 0;
  const score = 0.35 * proximity + 0.25 * operator + 0.25 * name + 0.15 * address;
  return {
    score: round(score, 3),
    breakdown: {
      distance_meters: round(distanceM, 1),
      proximity_score: round(proximity, 3),
      operator_score: operator,
      name_score: round(name, 3),
      address_score: round(address, 3),
    },
  };
}

export function dedupeDecision(
  input: { name: string; operatorName: string | null; address: string; latitude: number; longitude: number },
  candidates: DedupeCandidate[],
): { status: "matched" | "pending_review" | "new_station"; stationId: string | null; score: number; breakdown: Record<string, number> } {
  let best: DedupeCandidate | null = null;
  let bestScore = 0;
  let breakdown: Record<string, number> = {};
  for (const cand of candidates) {
    const s = scoreDedupe(input, cand);
    if (s.score > bestScore) {
      best = cand;
      bestScore = s.score;
      breakdown = s.breakdown;
    }
  }
  if (best && bestScore >= 0.82 && (breakdown.distance_meters ?? 999) <= 150)
    return { status: "matched", stationId: best.id, score: bestScore, breakdown };
  if (best && bestScore >= 0.55)
    return { status: "pending_review", stationId: best.id, score: bestScore, breakdown };
  return { status: "new_station", stationId: null, score: bestScore, breakdown };
}

// Minutes-equivalent planner penalty per stop by verification status. Listed /
// stale stations must lose to a verified station even if somewhat faster or
// closer, so these are deliberately larger than a typical detour difference.
export const VERIFICATION_PENALTY: Record<string, number> = {
  live_availability_confirmed: 0,
  operational_status_verified: 3,
  location_verified: 12,
  listed: 40,
  unknown_or_stale: 65,
  temporarily_unavailable: 999,
};

// --- verification % + 24h (single source of truth for API + planner) ---
// A station can never display a higher % than its verification status earns,
// whatever confidence_score an import wrote. Unverified (listed/stale) caps
// at 55/35 so the UI can show a low % and no verified badge.
export const VERIFICATION_CEILING_PCT: Record<string, number> = {
  live_availability_confirmed: 98,
  operational_status_verified: 92,
  location_verified: 80,
  listed: 78, // ceiling only for cross-matched listed; single-source LEV downgraded in data (cleanup 2026-12-19)
  unknown_or_stale: 35,
  temporarily_unavailable: 20,
};
const VERIFICATION_DEFAULT_PCT: Record<string, number> = {
  live_availability_confirmed: 95,
  operational_status_verified: 88,
  location_verified: 72,
  listed: 60,
  unknown_or_stale: 30,
  temporarily_unavailable: 15,
};
export const VERIFIED_STATUSES = new Set([
  "live_availability_confirmed", "operational_status_verified", "location_verified",
]);
export function verificationPercent(
  status: string, confidenceScore?: number | null,
): number {
  const ceiling = VERIFICATION_CEILING_PCT[status] ?? 35;
  let pct = VERIFICATION_DEFAULT_PCT[status] ?? 30;
  if (confidenceScore != null && Number.isFinite(confidenceScore)) {
    // Accept 0-1 (stored) or 0-100 (some imports) without double-scaling.
    pct = confidenceScore > 1 ? confidenceScore : confidenceScore * 100;
  }
  return Math.round(Math.max(0, Math.min(ceiling, pct)));
}
export const isVerifiedStatus = (status: string): boolean => VERIFIED_STATUSES.has(status);

export interface AuditedStationTrust {
  audit_verdict?: string | null;
  planner_eligible?: boolean | number | null;
  navigation_eligible?: boolean | number | null;
  access_level?: string | null;
  is_active?: boolean | number | null;
  verification_status?: string;
  confidence_score?: number | null;
}

const flagIsOn = (value: unknown, fallback = false): boolean =>
  value === true || value === 1 || value === "1" || (value == null && fallback);

const hasStationAudit = (station: AuditedStationTrust): boolean =>
  typeof station.audit_verdict === "string" && station.audit_verdict.length > 0;

// Legacy D1 rows have no audit_verdict and retain their existing behavior.
// Once a station is covered by the new audit, planning fails closed unless
// the audit confirms operation, public access and an explicit planner gate.
export function canPlanWithStation(station: AuditedStationTrust): boolean {
  if (!hasStationAudit(station)) return true;
  return station.audit_verdict === "confirmed_operational" &&
    flagIsOn(station.planner_eligible) &&
    flagIsOn(station.navigation_eligible) &&
    (station.access_level ?? "unknown") === "public" &&
    flagIsOn(station.is_active, true);
}

export function canNavigateToStation(station: AuditedStationTrust): boolean {
  if (!hasStationAudit(station)) return true;
  return flagIsOn(station.navigation_eligible) &&
    ["confirmed_operational", "confirmed_location_only"].includes(station.audit_verdict ?? "") &&
    !["private", "restricted"].includes(station.access_level ?? "unknown") &&
    flagIsOn(station.is_active, true);
}

export function stationIsVerified(
  station: AuditedStationTrust,
): boolean {
  if (!hasStationAudit(station)) return isVerifiedStatus(station.verification_status ?? "");
  return station.audit_verdict === "confirmed_operational";
}

export function stationVerificationPercent(
  station: AuditedStationTrust,
): number {
  if (!hasStationAudit(station)) {
    return verificationPercent(station.verification_status ?? "unknown_or_stale", station.confidence_score);
  }
  const base = verificationPercent(station.verification_status ?? "unknown_or_stale", station.confidence_score);
  switch (station.audit_verdict) {
    case "confirmed_operational": return Math.min(base, 95);
    case "confirmed_location_only": return Math.min(base, 70);
    case "plausible_listed": return Math.min(base, 45);
    default: return 0;
  }
}

export function stationTrustNote(station: AuditedStationTrust): string {
  if (!hasStationAudit(station)) return trustNote(station.verification_status ?? "unknown_or_stale");
  switch (station.audit_verdict) {
    case "confirmed_operational":
      return "Operational status confirmed by operator, official or recent check-in evidence. Live connector occupancy can still change; check the operator app.";
    case "confirmed_location_only":
      return "The charger or host location is independently confirmed, but working status is unproven. Check with the operator before relying on it.";
    case "plausible_listed":
      return "Listed by a registry or aggregator only; this station has not been independently confirmed.";
    case "contradicted_field":
      return "The audit found one or more material fields contradicted. Do not use this record for trip planning or navigation until corrected.";
    case "not_found":
      return "No site-specific public evidence was found. This does not prove the station does not exist; verify before relying on it.";
    default:
      return "Station audit is pending. This record is not eligible for trip planning until verified.";
  }
}


/** True ONLY when opening_hours explicitly says round-the-clock. Never infer
 * 24h from operator, verification status, or a late closing time. */
export function isOpen24Hours(openingHours: string | null | undefined): boolean {
  if (!openingHours) return false;
  const h = openingHours.toLowerCase().replace(/[\u2013\u2014]/g, "-");
  return (
    /\b24\s*[x\/]\s*7\b/.test(h) ||
    /\b24\s*hours?\b/.test(h) ||
    /\bopen\s+24\b/.test(h) ||
    /\b00:00\s*-\s*(24:00|23:59)\b/.test(h) ||
    /\b0:00\s*-\s*24:00\b/.test(h)
  );
}

// --- planner stop economics (pure, unit-tested) ---
export const MIN_CHARGE_SOC_PCT = 28; // minimum useful top-up at a stop
export const STOP_PENALTY_MIN = 18;   // plug-in, queue risk, exit/rejoin highway
export const MAX_DEPARTURE_SOC = 92;  // beyond this CCCV taper is punitive
export const HARD_MAX_DEPARTURE_SOC = 95;

/** Departure SOC for an intermediate stop: at least the 80% sweet spot, at
 * least arrival+MIN_CHARGE_SOC_PCT, and enough for the next leg — capped so
 * we never sit through the deep taper unless the next gap truly requires it. */
export function plannedDepartureSoc(arrivalSoc: number, neededSoc: number): number {
  const want = Math.max(80, arrivalSoc + MIN_CHARGE_SOC_PCT, neededSoc);
  const cap = neededSoc > MAX_DEPARTURE_SOC ? HARD_MAX_DEPARTURE_SOC : MAX_DEPARTURE_SOC;
  return Math.min(cap, Math.max(arrivalSoc, want));
}
/** Minutes-equivalent penalty for a stop that adds too little charge. Zero
 * when the increment is useful; steep below it so search prefers charging
 * more at an earlier/later stop or skipping this stop entirely. */
export function tinyTopUpPenaltyMin(arrivalSoc: number, departureSoc: number): number {
  const added = departureSoc - arrivalSoc;
  if (added >= MIN_CHARGE_SOC_PCT) return 0;
  if (added <= 0.5) return 240; // a stop that adds nothing is never a plan
  if (added >= 20) return (MIN_CHARGE_SOC_PCT - added) * 1; // acceptable, mildly discouraged
  return 8 + (20 - added) * 5; // genuinely tiny top-up: strongly discouraged
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export const nowIso = (): string => new Date().toISOString();
export const uuid = (): string => crypto.randomUUID();
