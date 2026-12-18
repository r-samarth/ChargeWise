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

export const navUrl = (lat: number, lon: number): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;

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
  if (soc < 55) return peakKw * 0.94;
  if (soc < 80) return peakKw * 0.68;
  if (soc < 92) return peakKw * 0.34;
  return peakKw * 0.16;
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
    if (!wanted.has(c.connector_type.toUpperCase())) continue;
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

export const VERIFICATION_PENALTY: Record<string, number> = {
  live_availability_confirmed: 0,
  operational_status_verified: 2,
  location_verified: 8,
  listed: 22,
  unknown_or_stale: 35,
};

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
