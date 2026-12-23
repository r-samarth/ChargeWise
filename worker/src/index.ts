// ChargeWise API on Cloudflare Workers (Free) + D1.
// Port of the FastAPI backend preserving the /api/v1 contract.
import { roleFromClaims, verifyFirebaseToken, type FirebaseClaims } from "./auth";
import {
  canNavigateToStation, canPlanWithStation, dedupeDecision, haversineKm,
  isOpen24Hours, navUrl, normalizeOperatorName, nowIso, parseJson, round,
  stationIsVerified, stationTrustNote, stationVerificationPercent, uuid,
} from "./lib";
import { planTrip, type AmenityRow, type StationRow } from "./planner";
import { REGIONS_SNAPSHOT, STATION_TOTAL_SNAPSHOT } from "./regionsSnapshot";
import { connectPostgres } from "./postgres-adapter";

export interface Env {
  DB: D1Database;
  HYPERDRIVE?: Hyperdrive;
  FIREBASE_PROJECT_ID?: string;
  APP_ENV?: string;
  CORS_ORIGINS?: string;
  OSRM_BASE_URL?: string;
  OPEN_METEO_ELEVATION_URL?: string;
  // Optional secret; only used to delete the Firebase Auth user on
  // DELETE /users/me. Everything else works keyless via JWKS verification.
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}

type Row = Record<string, any>;

class HttpError extends Error {
  public status: number;
  public detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}
const err = (status: number, detail: string) => new HttpError(status, detail);

// ---------------------------------------------------------------- helpers
// Default: private, no-store (authenticated/mutating responses). Public GETs
// pass PUBLIC_CACHE so Cloudflare/browsers absorb repeat reads instead of D1
// + Worker CPU on every pan-India page view. Short max-age keeps station
// data fresh; stale-while-revalidate hides revalidation latency.
const PUBLIC_CACHE =
  "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
const json = (data: unknown, status = 200, cache = "private, no-store"): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": cache },
  });

// Pan-India coordinate bounds (was South-India-only, which rejected e.g.
// Delhi/Jaipur trip plans and station imports outright).
const INDIA = { latMin: 6.0, latMax: 38.5, lonMin: 68.0, lonMax: 97.5 };
// Pagination caps: never load the whole (growing pan-India) station table in
// one response. Clients page through with page/page_size + total, or use
// bbox/nearby for map viewports.
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

const DEFAULT_CORS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://chargewise.samarth-r.dev",
  "https://frontend-691q.vercel.app",
  "https://frontend-691q-samarth-r18s-projects.vercel.app",
  "https://frontend-691q-git-main-samarth-r18s-projects.vercel.app",
];
const VERCEL_PREVIEW_RE = /^https:\/\/frontend-691q-[a-z0-9]+-samarth-r18s-projects\.vercel\.app$/;

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = (env.CORS_ORIGINS ? env.CORS_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_CORS);
  if (!origin || (!allowed.includes(origin) && !VERCEL_PREVIEW_RE.test(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    Vary: "Origin",
  };
}

// Per-isolate approximation of the FastAPI 120/min/IP sliding window.
const rateBuckets = new Map<string, number[]>();
function enforceRateLimit(req: Request): void {
  const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
  const now = Date.now();
  const bucket = (rateBuckets.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (bucket.length >= 120) throw err(429, "Rate limit exceeded. Please retry shortly.");
  bucket.push(now);
  rateBuckets.set(ip, bucket);
  if (rateBuckets.size > 5000) rateBuckets.clear();
}

async function bodyJson(req: Request): Promise<Row> {
  try {
    const data = await req.json();
    return (data && typeof data === "object" ? data : {}) as Row;
  } catch {
    throw err(422, "Request body must be valid JSON.");
  }
}

function requireFields(body: Row, fields: string[]): void {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || body[f] === "")
      throw err(422, `Field '${f}' is required.`);
  }
}
function numInRange(value: unknown, min: number, max: number, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max)
    throw err(422, `Field '${field}' must be between ${min} and ${max}.`);
  return n;
}
const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function uuidParam(s: string): string {
  if (!isUuid(s)) throw err(422, "Invalid UUID path parameter.");
  return s;
}
const escapeLike = (s: string) => s.replace(/[%_\\]/g, "\\$&");

// ------------------------------------------------------------- serializers
const operatorOut = (o: Row | null) => o && {
  id: o.id, slug: o.slug, name: o.name,
  official_website: o.official_website, android_app_url: o.android_app_url,
  ios_app_url: o.ios_app_url, support_phone: o.support_phone,
  support_email: o.support_email, payment_information: o.payment_information,
  reservation_support: o.reservation_support,
  api_or_ocpi_information: o.api_or_ocpi_information,
};
const connectorOut = (c: Row) => ({
  id: c.id, station_id: c.station_id, connector_type: c.connector_type,
  current_type: c.current_type, power_kw: c.power_kw,
  connector_count: c.connector_count, operational_status: c.operational_status,
  availability_status: c.availability_status,
  availability_updated_at: c.availability_updated_at,
  power_semantics: c.power_semantics ?? "unknown",
});
const amenityOut = (a: Row, distanceKm?: number) => ({
  id: a.id, name: a.name, category: a.category, address: a.address, city: a.city,
  latitude: a.latitude, longitude: a.longitude, opening_hours: a.opening_hours,
  rating: a.rating, family_friendly_tags: parseJson(a.family_friendly_tags, []),
  source: a.source,
  distance_km: distanceKm !== undefined ? round(distanceKm, 3) : null,
  navigation_url: navUrl(a.latitude, a.longitude),
});
function stationOut(s: Row, operator: Row | null, connectors: Row[], distanceKm?: number) {
  return {
    id: s.id, name: s.name, operator_id: s.operator_id,
    operator: operatorOut(operator),
    address: s.address, city: s.city, district: s.district, state: s.state,
    latitude: s.latitude, longitude: s.longitude, charging_type: s.charging_type,
    opening_hours: s.opening_hours,
    pricing_info: s.pricing_verified ? s.pricing_info : null,
    pricing_verified: !!s.pricing_verified,
    amenities_summary: parseJson(s.amenities_summary, []),
    official_station_url: s.official_station_url, phone: s.phone,
    source: s.source, source_id: s.source_id,
    verification_status: s.verification_status,
    // confidence_score is normalised to the verification ceiling so existing
    // clients rendering confidence_score*100 show a low % for unverified
    // stations; verification_percent is the explicit field for new clients.
    confidence_score: s.audit_verdict == null ? stationVerificationPercent(s) / 100 : null,
    verification_percent: s.audit_verdict == null ? stationVerificationPercent(s) : null,
    is_verified: stationIsVerified(s),
    is_location_verified: s.audit_verdict === "confirmed_location_only" ||
      (s.audit_verdict == null && s.verification_status === "location_verified"),
    audit_verdict: s.audit_verdict ?? null,
    audit_tier: s.audit_tier ?? null,
    access_level: s.access_level ?? "unknown",
    planner_eligible: s.audit_verdict == null ? null : canPlanWithStation(s),
    navigation_eligible: s.audit_verdict == null ? null : canNavigateToStation(s),
    canonical_station_id: s.canonical_station_id ?? null,
    google_place_id: s.google_place_id ?? null,
    // 24h ONLY from explicit opening_hours, never inferred.
    is_open_24_hours: isOpen24Hours(s.opening_hours),
    last_verified_at: s.last_verified_at, data_updated_at: s.data_updated_at,
    is_active: !!s.is_active,
    connectors: connectors.map(connectorOut),
    distance_km: distanceKm !== undefined ? round(distanceKm, 3) : null,
    navigation_url: canNavigateToStation(s) ? navUrl(s.latitude, s.longitude, s.name, s.address, s.google_place_id) : null,
    trust_note: stationTrustNote(s),
  };
}
const userOut = (u: Row) => ({
  id: u.id, firebase_uid: u.firebase_uid, email: u.email,
  display_name: u.display_name, phone: u.phone, role: u.role,
  account_status: u.account_status, created_at: u.created_at, updated_at: u.updated_at,
});
const catalogOut = (v: Row) => ({
  id: v.id, manufacturer: v.manufacturer, model: v.model, variant: v.variant,
  model_year: v.model_year, battery_capacity_kwh: v.battery_capacity_kwh,
  usable_battery_kwh: v.usable_battery_kwh,
  consumption_kwh_per_100km: v.consumption_kwh_per_100km,
  connector_types: parseJson(v.connector_types, []),
  max_ac_power_kw: v.max_ac_power_kw, max_dc_power_kw: v.max_dc_power_kw,
  charging_curve_json: parseJson(v.charging_curve_json, null),
  specs_source: v.specs_source, specs_notes: v.specs_notes,
});
const vehicleOut = (v: Row) => ({
  ...catalogOut(v), specs_notes: undefined,
  id: v.id, user_id: v.user_id, nickname: v.nickname,
  is_default: !!v.is_default, created_at: v.created_at, updated_at: v.updated_at,
});

// ------------------------------------------------------------------- auth
interface AuthedUser { user: Row; claims: FirebaseClaims }

async function requireUser(req: Request, env: Env): Promise<AuthedUser> {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw err(401, "Missing bearer token.");
  const claims = await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID ?? "demo-chargewise");
  if (!claims) throw err(401, "Invalid or expired token.");
  const role = roleFromClaims(claims);
  let user = await env.DB.prepare("SELECT * FROM users WHERE firebase_uid = ?")
    .bind(claims.sub).first<Row>();
  const now = nowIso();
  if (!user) {
    const email = claims.email ?? `${claims.sub}@firebase.local`;
    user = {
      id: uuid(), firebase_uid: claims.sub, email,
      display_name: claims.name ?? email.split("@")[0], phone: null,
      role, account_status: "active", created_at: now, updated_at: now,
    };
    await env.DB.prepare(
      `INSERT INTO users (id, firebase_uid, email, display_name, phone, role, account_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(user.id, user.firebase_uid, user.email, user.display_name, null, role, "active", now, now).run();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO user_preferences (user_id, preferences_json, updated_at) VALUES (?, ?, ?)`,
    ).bind(user.id, JSON.stringify(defaultPreferences()), now).run();
  } else if (role === "admin" && user.role !== "admin") {
    // Admin claim promotes DB role (never demotes), matching FastAPI behaviour.
    await env.DB.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?")
      .bind(now, user.id).run();
    user.role = "admin";
  }
  if (user.account_status !== "active") throw err(403, "Account is disabled.");
  return { user, claims };
}

async function requireAdmin(req: Request, env: Env): Promise<AuthedUser> {
  const authed = await requireUser(req, env);
  if (roleFromClaims(authed.claims) !== "admin" || authed.user.role !== "admin")
    throw err(403, "Administrator privileges required.");
  return authed;
}

function defaultPreferences() {
  return {
    preferredUnits: "metric",
    preferredMapStyle: "standard",
    preferredRouteSettings: {
      reserveSocPct: 15, preferFastChargers: true, maxDetourKm: 12,
      preferredAmenities: ["restaurant", "washroom"],
    },
    preferredNotificationSettings: {
      tripReminders: true, dataAlerts: true, emailDigest: false,
    },
  };
}

async function audit(env: Env, actorId: string, action: string, entityType: string,
                     entityId: string, details: Row): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(uuid(), actorId, action, entityType, entityId, JSON.stringify(details), nowIso()).run();
}

async function notifyTripSaved(env: Env, userId: string, tripId: string, title: string): Promise<void> {
  const key = `trip_saved:${tripId}`;
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO notifications
       (id, user_id, title, message, type, read, related_entity_id, deep_link, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, 'trip', 0, ?, ?, ?, ?)`,
    ).bind(uuid(), userId, "Trip saved", `Your trip "${title}" has been saved.`,
           tripId, `/trips/${tripId}`, key, now),
    env.DB.prepare(
      `INSERT OR IGNORE INTO activity
       (id, user_id, type, title, description, related_entity_id, metadata_json, idempotency_key, created_at)
       VALUES (?, ?, 'trip_saved', ?, ?, ?, '{}', ?, ?)`,
    ).bind(uuid(), userId, "Trip saved", `Saved trip "${title}".`, tripId, key, now),
  ]);
}

// --------------------------------------------------------- station loading
// D1 allows at most 100 bound parameters per query, so any dynamic
// IN (?, ?, ...) list must be chunked well below that limit.
const D1_IN_CHUNK = 50;

async function selectWhereIn(
  env: Env, sqlForPlaceholders: (placeholders: string) => string, ids: unknown[],
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += D1_IN_CHUNK) {
    const chunk = ids.slice(i, i + D1_IN_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await env.DB.prepare(sqlForPlaceholders(placeholders))
      .bind(...chunk).all<Row>();
    rows.push(...results);
  }
  return rows;
}

async function loadStationsWithRelations(
  env: Env, stationRows: Row[],
): Promise<Array<{ station: Row; operator: Row | null; connectors: Row[] }>> {
  if (!stationRows.length) return [];
  const ids = stationRows.map((s) => s.id);
  const operatorIds = [...new Set(stationRows.map((s) => s.operator_id).filter(Boolean))];
  const [connectors, operators] = await Promise.all([
    selectWhereIn(
      env,
      (ph) => `SELECT id, station_id, connector_type, current_type, power_kw,
                      connector_count, operational_status, availability_status,
                      availability_updated_at${env.APP_ENV === "staging" ? ", power_semantics, power_evidence_url" : ""}
               FROM charging_connectors WHERE station_id IN (${ph}) AND connector_count > 0`,
      ids,
    ),
    // Only the operators these stations reference (was: whole operators table
    // on every station read).
    operatorIds.length
      ? selectWhereIn(env, (ph) => `SELECT * FROM operators WHERE id IN (${ph})`, operatorIds)
      : Promise.resolve([] as Row[]),
  ]);
  const connByStation = new Map<string, Row[]>();
  for (const c of connectors) {
    const list = connByStation.get(c.station_id) ?? [];
    list.push(c);
    connByStation.set(c.station_id, list);
  }
  const opById = new Map(operators.map((o) => [o.id, o]));
  return stationRows.map((station) => ({
    station,
    operator: station.operator_id ? opById.get(station.operator_id) ?? null : null,
    connectors: connByStation.get(station.id) ?? [],
  }));
}

function bbox(lat: number, lon: number, radiusKm: number) {
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return { latMin: lat - dLat, latMax: lat + dLat, lonMin: lon - dLon, lonMax: lon + dLon };
}

async function nearbyAmenities(env: Env, lat: number, lon: number, radiusKm: number,
                               category: string | null, limit: number) {
  const b = bbox(lat, lon, radiusKm);
  let sql = `SELECT * FROM amenities WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?`;
  const params: unknown[] = [b.latMin, b.latMax, b.lonMin, b.lonMax];
  if (category) { sql += " AND category = ?"; params.push(category); }
  sql += " LIMIT ?";
  params.push(Math.min(500, limit * 10));
  const { results } = await env.DB.prepare(sql).bind(...params).all<Row>();
  return results
    .map((a) => ({ a, d: haversineKm(lat, lon, a.latitude, a.longitude) }))
    .filter((x) => x.d <= radiusKm)
    .sort((x, y) => x.d - y.d)
    .slice(0, limit);
}

// ------------------------------------------------------------ public routes
async function listStations(env: Env, url: URL): Promise<Response> {
  const q = url.searchParams;
  const page = Math.min(1000, Math.max(1, Math.floor(Number(q.get("page") ?? 1)) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE,
    Math.max(1, Math.floor(Number(q.get("page_size") ?? DEFAULT_PAGE_SIZE)) || DEFAULT_PAGE_SIZE));
  const where: string[] = ["s.is_active = 1"];
  const params: unknown[] = [];
  const like = (cols: string[], value: string) => {
    where.push(`(${cols.map((c) => `LOWER(${c}) LIKE LOWER(?) ESCAPE '\\'`).join(" OR ")})`);
    for (const _ of cols) params.push(`%${escapeLike(value)}%`);
  };
  if (q.get("q")) like(["s.name", "s.address", "s.city", "s.district", "s.state"], q.get("q")!);
  if (q.get("city")) like(["s.city"], q.get("city")!);
  if (q.get("district")) like(["s.district"], q.get("district")!);
  // Exact state match on the canonical name from /stations/regions.
  // LOWER(s.state) defeated the state index and full-scanned ~29k rows per
  // request, burning the D1 free rows-read quota (2026-12-19 outage).
  if (q.get("state")) {
    where.push("s.state = ?");
    params.push(q.get("state")!.trim());
  }
  // Optional map-viewport bbox: load only what is on screen, paginated.
  const bboxParams = ["min_lat", "max_lat", "min_lon", "max_lon"].map((k) => q.get(k));
  if (bboxParams.some((v) => v !== null)) {
    if (bboxParams.some((v) => v === null || !Number.isFinite(Number(v))))
      throw err(422, "min_lat, max_lat, min_lon and max_lon must all be numbers.");
    const [minLat, maxLat, minLon, maxLon] = bboxParams.map(Number);
    if (minLat > maxLat || minLon > maxLon || maxLat - minLat > 20 || maxLon - minLon > 20)
      throw err(422, "Invalid or oversized bounding box.");
    where.push("s.latitude BETWEEN ? AND ? AND s.longitude BETWEEN ? AND ?");
    params.push(minLat, maxLat, minLon, maxLon);
  }
  if (q.get("operator")) {
    where.push("s.operator_id IN (SELECT id FROM operators WHERE slug = ?)");
    params.push(q.get("operator"));
  }
  if (q.get("verification_status")) {
    where.push("s.verification_status = ?");
    params.push(q.get("verification_status"));
  }
  if (q.get("connector_type") || q.get("min_power_kw")) {
    let sub = "EXISTS (SELECT 1 FROM charging_connectors c WHERE c.station_id = s.id";
    if (q.get("connector_type")) {
      sub += " AND c.connector_type = ?";
      params.push(q.get("connector_type")!.toUpperCase());
    }
    if (q.get("min_power_kw")) {
      sub += " AND c.power_kw >= ?";
      params.push(Math.max(0, Number(q.get("min_power_kw")) || 0));
    }
    where.push(sub + ")");
  }
  const whereSql = where.join(" AND ");
  // No COUNT(*) here: counting scanned every matching row (~27k rows-read
  // per page view) and exhausted D1's 5M/day free quota on 2026-12-19.
  // Fetch one extra row to compute has_next; total comes from the snapshot
  // for the unfiltered list and is null for filtered views (unknown without
  // a scan). Edge caching (below) absorbs repeat views.
  const { results } = await env.DB.prepare(
    `SELECT s.* FROM charging_stations s WHERE ${whereSql}
     ORDER BY s.confidence_score DESC, s.name ASC LIMIT ? OFFSET ?`,
  ).bind(...params, pageSize + 1, (page - 1) * pageSize).all<Row>();
  const hasNext = results.length > pageSize;
  const pageRows = hasNext ? results.slice(0, pageSize) : results;
  const loaded = await loadStationsWithRelations(env, pageRows);
  const unfiltered = where.length === 1; // only s.is_active = 1
  return json({
    items: loaded.map((x) => stationOut(x.station, x.operator, x.connectors)),
    total: unfiltered ? STATION_TOTAL_SNAPSHOT : null,
    page, page_size: pageSize, has_next: hasNext,
  }, 200, PUBLIC_CACHE);
}

async function stationRegions(_env: Env): Promise<Response> {
  // Snapshot, not a GROUP BY over all stations (see regionsSnapshot.ts).
  return json(REGIONS_SNAPSHOT, 200, PUBLIC_CACHE);
}

async function nearbyStations(env: Env, url: URL): Promise<Response> {
  const lat = numInRange(url.searchParams.get("lat"), -90, 90, "lat");
  const lon = numInRange(url.searchParams.get("lon"), -180, 180, "lon");
  const radius = Math.min(100, Math.max(0.1, Number(url.searchParams.get("radius_km") ?? 25) || 25));
  const limit = Math.min(50, Math.max(1, Math.floor(Number(url.searchParams.get("limit") ?? 30)) || 30));
  const b = bbox(lat, lon, radius);
  let sql = `SELECT * FROM charging_stations WHERE is_active = 1
             AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?`;
  const params: unknown[] = [b.latMin, b.latMax, b.lonMin, b.lonMax];
  const connectorType = url.searchParams.get("connector_type");
  if (connectorType) {
    sql += ` AND EXISTS (SELECT 1 FROM charging_connectors c
             WHERE c.station_id = charging_stations.id AND c.connector_type = ?)`;
    params.push(connectorType.toUpperCase());
  }
  // Pre-limit in SQL by squared-degree distance so a dense city bbox never
  // materialises thousands of rows in the Worker; haversine refines below.
  sql += ` ORDER BY (latitude - ?) * (latitude - ?) + (longitude - ?) * (longitude - ?) LIMIT ?`;
  params.push(lat, lat, lon, lon, limit * 4);
  const { results } = await env.DB.prepare(sql).bind(...params).all<Row>();
  const near = results
    .map((s) => ({ s, d: haversineKm(lat, lon, s.latitude, s.longitude) }))
    .filter((x) => x.d <= radius)
    .sort((a, b2) => a.d - b2.d)
    .slice(0, limit);
  const loaded = await loadStationsWithRelations(env, near.map((x) => x.s));
  return json(loaded.map((x, i) => stationOut(x.station, x.operator, x.connectors, near[i].d)), 200, PUBLIC_CACHE);
}

async function stationDetail(env: Env, id: string): Promise<Response> {
  const station = await env.DB.prepare("SELECT * FROM charging_stations WHERE id = ?")
    .bind(id).first<Row>();
  if (!station) throw err(404, "Station not found.");
  const [loaded] = await loadStationsWithRelations(env, [station]);
  const [amenities, sourceCount] = await Promise.all([
    nearbyAmenities(env, station.latitude, station.longitude, 5, null, 12),
    env.DB.prepare("SELECT COUNT(*) AS n FROM station_source_records WHERE station_id = ?")
      .bind(id).first<Row>(),
  ]);
  const ref = station.last_verified_at ?? station.data_updated_at ?? station.updated_at;
  const isStale = !ref || Date.now() - Date.parse(ref) > 180 * 86400_000;
  return json({
    ...stationOut(loaded.station, loaded.operator, loaded.connectors),
    nearby_amenities: amenities.map((x) => amenityOut(x.a, x.d)),
    source_records_count: sourceCount?.n ?? 0,
    is_stale: isStale,
  }, 200, PUBLIC_CACHE);
}

async function analyticsOverview(env: Env): Promise<Response> {
  const [byState, byDistrict, byOperator, byVerification, byConnector, power, totals] =
    await Promise.all([
      env.DB.prepare(`SELECT state AS k, COUNT(*) AS n FROM charging_stations
                      WHERE is_active = 1 GROUP BY state ORDER BY n DESC`).all<Row>(),
      env.DB.prepare(`SELECT district AS k, COUNT(*) AS n FROM charging_stations
                      WHERE is_active = 1 GROUP BY district ORDER BY n DESC`).all<Row>(),
      env.DB.prepare(`SELECT COALESCE(o.name, 'Independent / Unassigned') AS k, COUNT(*) AS n
                      FROM charging_stations s LEFT JOIN operators o ON o.id = s.operator_id
                      WHERE s.is_active = 1 GROUP BY k ORDER BY n DESC`).all<Row>(),
      env.DB.prepare(`SELECT verification_status AS k, COUNT(*) AS n FROM charging_stations
                      WHERE is_active = 1 GROUP BY verification_status ORDER BY n DESC`).all<Row>(),
      env.DB.prepare(`SELECT connector_type AS k, COUNT(*) AS n FROM charging_connectors
                      GROUP BY connector_type ORDER BY n DESC`).all<Row>(),
      env.DB.prepare(`SELECT
                        SUM(CASE WHEN power_kw IS NOT NULL AND power_kw <= 7.4 THEN connector_count ELSE 0 END) AS ac,
                        SUM(CASE WHEN power_kw > 7.4 AND power_kw <= 25 THEN connector_count ELSE 0 END) AS b25,
                        SUM(CASE WHEN power_kw > 25 AND power_kw <= 60 THEN connector_count ELSE 0 END) AS b60,
                        SUM(CASE WHEN power_kw > 60 THEN connector_count ELSE 0 END) AS ultra,
                        SUM(CASE WHEN power_kw IS NULL THEN connector_count ELSE 0 END) AS unknown
                      FROM charging_connectors`).first<Row>(),
      env.DB.prepare(`SELECT
                        (SELECT COUNT(*) FROM charging_stations WHERE is_active = 1) AS stations,
                        (SELECT COALESCE(SUM(connector_count), 0) FROM charging_connectors) AS connectors,
                        (SELECT COUNT(*) FROM operators) AS operators`).first<Row>(),
    ]);
  const buckets: Array<[string, number]> = [
    ["<= 7.4 kW (AC)", power?.ac ?? 0], ["11–25 kW", power?.b25 ?? 0],
    ["30–60 kW (DC)", power?.b60 ?? 0], ["> 60 kW (Ultra-Fast)", power?.ultra ?? 0],
    ["Unknown", power?.unknown ?? 0],
  ];
  return json({
    total_stations: totals?.stations ?? 0,
    total_connectors: totals?.connectors ?? 0,
    total_operators: totals?.operators ?? 0,
    stations_by_state: byState.results.map((r) => ({ state: r.k, count: r.n })),
    stations_by_district: byDistrict.results.map((r) => ({ district: r.k, count: r.n })),
    stations_by_operator: byOperator.results.map((r) => ({ operator: r.k, count: r.n })),
    connectors_by_type: byConnector.results.map((r) => ({ connector_type: r.k, count: r.n })),
    power_kw_distribution: buckets.filter(([, n]) => n > 0).map(([bucket, count]) => ({ bucket, count })),
    verification_breakdown: byVerification.results.map((r) => ({ status: r.k, count: r.n })),
    karnataka_ev_benchmark: {
      source: "MoRTH VAHAN & BEE Public Disclosures (2024–2026)",
      ev_registrations_2024: 177646, ev_registrations_2025_ytd_nov: 169704,
      bengaluru_2024: 100150, bengaluru_2025_ytd_nov: 91693,
      kerc_lt6c_tariff_inr_per_kwh: 4.5,
    },
    south_india_ev_benchmark: {
      source: "MoRTH VAHAN & BEE State Tariff Disclosures",
      states_covered: ["Karnataka", "Tamil Nadu", "Kerala", "Andhra Pradesh", "Telangana", "Puducherry"],
      ev_tariffs_inr_per_kwh: {
        Karnataka: 4.5, Kerala: 5.5, Telangana: 6.0,
        "Andhra Pradesh": 6.7, "Tamil Nadu": "6.00-9.00 (ToD)",
      },
    },
  }, 200, "public, max-age=300, s-maxage=900, stale-while-revalidate=1800");
}

// ------------------------------------------------- users / prefs / inbox
async function deleteFirebaseAuthUser(env: Env, uid: string): Promise<void> {
  // Best-effort, only when the service-account secret is configured.
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return;
  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    const now = Math.floor(Date.now() / 1000);
    const enc = (obj: unknown) =>
      btoa(JSON.stringify(obj)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
      iss: sa.client_email, sub: sa.client_email,
      aud: "https://oauth2.googleapis.com/token",
      iat: now, exp: now + 3600,
      scope: "https://www.googleapis.com/auth/identitytoolkit",
    })}`;
    const pem = String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey(
      "pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
    const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${sigB64}`,
      }),
    });
    if (!tokenRes.ok) return;
    const { access_token } = (await tokenRes.json()) as Row;
    await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:delete`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ localId: uid }),
      },
    );
  } catch { /* best-effort, matching FastAPI behaviour */ }
}

function validatePreferences(body: Row): Row {
  const defaults = defaultPreferences();
  const prefs: Row = {
    preferredUnits: body.preferredUnits ?? defaults.preferredUnits,
    preferredMapStyle: body.preferredMapStyle ?? defaults.preferredMapStyle,
    preferredRouteSettings: { ...defaults.preferredRouteSettings, ...(body.preferredRouteSettings ?? {}) },
    preferredNotificationSettings: {
      ...defaults.preferredNotificationSettings, ...(body.preferredNotificationSettings ?? {}),
    },
  };
  if (!["metric", "imperial"].includes(prefs.preferredUnits))
    throw err(422, "preferredUnits must be metric or imperial.");
  if (!["standard", "terrain"].includes(prefs.preferredMapStyle))
    throw err(422, "preferredMapStyle must be standard or terrain.");
  const rs = prefs.preferredRouteSettings;
  rs.reserveSocPct = numInRange(rs.reserveSocPct, 5, 50, "reserveSocPct");
  rs.maxDetourKm = numInRange(rs.maxDetourKm, 1, 50, "maxDetourKm");
  rs.preferFastChargers = !!rs.preferFastChargers;
  rs.preferredAmenities = Array.isArray(rs.preferredAmenities)
    ? rs.preferredAmenities.slice(0, 10).map(String) : defaults.preferredRouteSettings.preferredAmenities;
  const ns = prefs.preferredNotificationSettings;
  ns.tripReminders = !!ns.tripReminders;
  ns.dataAlerts = !!ns.dataAlerts;
  ns.emailDigest = !!ns.emailDigest;
  return prefs;
}

const notificationOut = (n: Row) => ({
  id: n.id, title: n.title, message: n.message, type: n.type,
  read: !!n.read, createdAt: n.created_at,
  relatedEntityId: n.related_entity_id, deepLink: n.deep_link,
});
const activityOut = (a: Row) => ({
  id: a.id, type: a.type, title: a.title, description: a.description,
  createdAt: a.created_at, relatedEntityId: a.related_entity_id,
  metadata: parseJson(a.metadata_json, {}),
});

// ---------------------------------------------------------------- vehicles
const CONNECTOR_TYPES = new Set([
  "CCS2", "TYPE_2", "CHADEMO", "BHARAT_DC_001", "BHARAT_AC_001",
  "ATHER_PROPRIETARY", "TYPE_6",
]);

function validateVehicle(body: Row, partial: boolean, existing?: Row): Row {
  const merged: Row = { ...(existing ?? {}), ...body };
  if (!partial) {
    requireFields(body, ["nickname", "manufacturer", "model", "variant", "model_year",
      "battery_capacity_kwh", "usable_battery_kwh", "consumption_kwh_per_100km",
      "connector_types", "max_ac_power_kw", "max_dc_power_kw"]);
  }
  const out: Row = {};
  const str = (f: string, max: number) => {
    if (merged[f] !== undefined) {
      const v = String(merged[f]).trim();
      if (!v || v.length > max) throw err(422, `Field '${f}' is invalid.`);
      out[f] = v;
    }
  };
  str("nickname", 100); str("manufacturer", 80); str("model", 80); str("variant", 120);
  if (merged.model_year !== undefined)
    out.model_year = Math.round(numInRange(merged.model_year, 2015, 2030, "model_year"));
  if (merged.battery_capacity_kwh !== undefined)
    out.battery_capacity_kwh = numInRange(merged.battery_capacity_kwh, 0.5, 250, "battery_capacity_kwh");
  if (merged.usable_battery_kwh !== undefined)
    out.usable_battery_kwh = numInRange(merged.usable_battery_kwh, 0.1, 250, "usable_battery_kwh");
  if (merged.consumption_kwh_per_100km !== undefined)
    out.consumption_kwh_per_100km = numInRange(merged.consumption_kwh_per_100km, 1, 60, "consumption_kwh_per_100km");
  if (merged.max_ac_power_kw !== undefined)
    out.max_ac_power_kw = numInRange(merged.max_ac_power_kw, 0, 50, "max_ac_power_kw");
  if (merged.max_dc_power_kw !== undefined)
    out.max_dc_power_kw = numInRange(merged.max_dc_power_kw, 0, 400, "max_dc_power_kw");
  if (out.usable_battery_kwh !== undefined && out.battery_capacity_kwh !== undefined &&
      out.usable_battery_kwh > out.battery_capacity_kwh)
    throw err(422, "usable_battery_kwh cannot exceed battery_capacity_kwh.");
  if (out.max_ac_power_kw === 0 && out.max_dc_power_kw === 0)
    throw err(422, "Vehicle must support AC or DC charging.");
  if (merged.connector_types !== undefined) {
    if (!Array.isArray(merged.connector_types) ||
        merged.connector_types.length < 1 || merged.connector_types.length > 6)
      throw err(422, "connector_types must contain 1-6 entries.");
    const types = [...new Set(merged.connector_types.map((t: unknown) => String(t).toUpperCase()))];
    for (const t of types)
      if (!CONNECTOR_TYPES.has(t)) throw err(422, `Unsupported connector type: ${t}`);
    out.connector_types = types;
  }
  if ("charging_curve_json" in body) out.charging_curve_json = body.charging_curve_json;
  if (body.specs_source !== undefined) {
    if (!["user_entered", "oem_verified", "estimated"].includes(body.specs_source))
      throw err(422, "Invalid specs_source.");
    out.specs_source = body.specs_source;
  }
  if (body.is_default !== undefined) out.is_default = !!body.is_default;
  return out;
}

async function getOwnedVehicle(env: Env, userId: string, vehicleId: string): Promise<Row> {
  const vehicle = await env.DB.prepare("SELECT * FROM vehicles WHERE id = ? AND user_id = ?")
    .bind(vehicleId, userId).first<Row>();
  if (!vehicle) throw err(404, "Vehicle not found.");
  return vehicle;
}

// ------------------------------------------------------------------- trips
function tripStopOut(stop: Row, station: Row | null, operator: Row | null,
                     connectors: Row[], amenities: Row[]) {
  const connector = connectors.find((c) => c.id === stop.connector_id) ?? connectors[0] ?? null;
  return {
    id: stop.id, stop_order: stop.stop_order,
    station_id: stop.station_id, connector_id: stop.connector_id,
    station_name: stop.station_name_snapshot,
    city: station?.city ?? null, district: station?.district ?? null,
    latitude: station?.latitude ?? null, longitude: station?.longitude ?? null,
    connector_type: connector?.connector_type ?? "CCS2",
    rated_power_kw: connector?.power_kw ?? stop.estimated_power_kw,
    effective_power_kw: stop.estimated_power_kw,
    verification_status: station?.verification_status ?? "unknown_or_stale",
    verification_percent: station && station.audit_verdict == null ? stationVerificationPercent(station) : null,
    confidence_score: station && station.audit_verdict == null ? stationVerificationPercent(station) / 100 : null,
    is_verified: station ? stationIsVerified(station) : false,
    audit_verdict: station?.audit_verdict ?? null,
    planner_eligible: station ? canPlanWithStation(station) : false,
    is_open_24_hours: isOpen24Hours(station?.opening_hours),
    availability_status: connector?.availability_status ?? "unknown",
    distance_from_origin_km: stop.distance_from_origin_km,
    detour_km: stop.detour_km,
    arrival_soc_pct: stop.arrival_soc_pct, departure_soc_pct: stop.departure_soc_pct,
    energy_added_kwh: stop.energy_added_kwh,
    estimated_charge_minutes: stop.estimated_charge_minutes,
    selection_reason: stop.selection_reason,
    navigation_url: station && canNavigateToStation(station)
      ? navUrl(station.latitude, station.longitude, station.name, station.address, station.google_place_id) : null,
    trust_note: station ? stationTrustNote(station) : "Station record is unavailable.",
    operator: operatorOut(operator),
    nearby_amenities: amenities.map((a) => amenityOut(a)),
    alternatives: parseJson(stop.alternatives_json, []),
    is_backup: !!stop.is_backup,
  };
}

async function tripDetailOut(env: Env, trip: Row) {
  const prefs = parseJson<Row>(trip.preferences_json, {});
  const { results: stops } = await env.DB.prepare(
    "SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY stop_order",
  ).bind(trip.id).all<Row>();
  const stationIds = stops.map((s) => s.station_id).filter(Boolean);
  let loaded: Awaited<ReturnType<typeof loadStationsWithRelations>> = [];
  if (stationIds.length) {
    const results = await selectWhereIn(
      env,
      (ph) => `SELECT * FROM charging_stations WHERE id IN (${ph})`,
      stationIds,
    );
    loaded = await loadStationsWithRelations(env, results);
  }
  const byId = new Map(loaded.map((x) => [x.station.id, x]));
  // Amenities only near the stops (was: whole amenities table per trip read).
  const stopStations = loaded.map((x) => x.station);
  let allAmenities: Row[] = [];
  if (stopStations.length) {
    const lats = stopStations.map((x) => x.latitude), lons = stopStations.map((x) => x.longitude);
    const { results } = await env.DB.prepare(
      `SELECT * FROM amenities WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? LIMIT 1000`,
    ).bind(Math.min(...lats) - 0.06, Math.max(...lats) + 0.06,
           Math.min(...lons) - 0.06, Math.max(...lons) + 0.06).all<Row>();
    allAmenities = results;
  }
  const stopsOut = stops.map((stop) => {
    const entry = stop.station_id ? byId.get(stop.station_id) : undefined;
    const amenities = entry
      ? allAmenities
          .map((a) => ({ a, d: haversineKm(entry.station.latitude, entry.station.longitude, a.latitude, a.longitude) }))
          .filter((x) => x.d <= 5).sort((x, y) => x.d - y.d).slice(0, 12).map((x) => x.a)
      : [];
    return tripStopOut(stop, entry?.station ?? null, entry?.operator ?? null,
                       entry?.connectors ?? [], amenities);
  });
  const chargeMinutes = trip.estimated_charge_minutes;
  return {
    id: trip.id, feasible: true, failure_reason: null, title: trip.title,
    origin_name: trip.origin_name, origin_lat: trip.origin_lat, origin_lon: trip.origin_lon,
    destination_name: trip.destination_name,
    destination_lat: trip.destination_lat, destination_lon: trip.destination_lon,
    start_soc_pct: trip.start_soc_pct,
    target_arrival_soc_pct: trip.target_arrival_soc_pct,
    reserve_soc_pct: prefs.reserve_soc_pct ?? 12,
    total_distance_km: trip.total_distance_km,
    estimated_drive_minutes: trip.estimated_drive_minutes,
    estimated_charge_minutes: chargeMinutes,
    total_trip_minutes: trip.estimated_drive_minutes + chargeMinutes,
    total_energy_kwh: trip.total_energy_kwh,
    arrival_soc_pct: trip.arrival_soc_pct,
    remaining_range_km: prefs.remaining_range_km ?? null,
    routing_source: trip.routing_source,
    elevation_adjusted: !!prefs.elevation_adjusted,
    route_geojson: parseJson(trip.route_geojson, {}),
    explanation_summary: trip.explanation_summary,
    assumptions: parseJson(trip.assumptions_json, []),
    limitations: prefs.limitations ?? [],
    stops: stopsOut,
    soc_profile: prefs.soc_profile ?? [],
    is_saved: !!trip.is_saved, created_at: trip.created_at,
  };
}

const tripSummaryOut = (t: Row) => ({
  id: t.id, title: t.title, vehicle_id: t.vehicle_id,
  origin_name: t.origin_name, destination_name: t.destination_name,
  start_soc_pct: t.start_soc_pct, target_arrival_soc_pct: t.target_arrival_soc_pct,
  total_distance_km: t.total_distance_km,
  estimated_drive_minutes: t.estimated_drive_minutes,
  estimated_charge_minutes: t.estimated_charge_minutes,
  total_energy_kwh: t.total_energy_kwh, arrival_soc_pct: t.arrival_soc_pct,
  routing_source: t.routing_source, is_saved: !!t.is_saved, status: t.status,
  created_at: t.created_at,
});

async function planTripRoute(req: Request, env: Env, user: Row): Promise<Response> {
  const body = await bodyJson(req);
  requireFields(body, ["vehicle_id", "origin_name", "origin_lat", "origin_lon",
    "destination_name", "destination_lat", "destination_lon", "start_soc_pct"]);
  const vehicleRow = await getOwnedVehicle(env, user.id, uuidParam(String(body.vehicle_id)));
  const input = {
    originName: String(body.origin_name),
    originLat: numInRange(body.origin_lat, INDIA.latMin, INDIA.latMax, "origin_lat"),
    originLon: numInRange(body.origin_lon, INDIA.lonMin, INDIA.lonMax, "origin_lon"),
    destinationName: String(body.destination_name),
    destinationLat: numInRange(body.destination_lat, INDIA.latMin, INDIA.latMax, "destination_lat"),
    destinationLon: numInRange(body.destination_lon, INDIA.lonMin, INDIA.lonMax, "destination_lon"),
    startSoc: numInRange(body.start_soc_pct, 5, 100, "start_soc_pct"),
    targetSoc: numInRange(body.target_arrival_soc_pct ?? 20, 5, 90, "target_arrival_soc_pct"),
    reserveSoc: 0, maxStops: body.max_stops == null ? null
      : Math.round(numInRange(body.max_stops, 0, 16, "max_stops")),
    maxDetourKm: numInRange(body.max_detour_km ?? 12, 1, 50, "max_detour_km"),
    preferFastDc: body.prefer_fast_dc !== false,
    preferredAmenities: Array.isArray(body.preferred_amenities)
      ? body.preferred_amenities.slice(0, 10).map(String) : [],
    includeUnverified: !!body.include_unverified_stations,
  };
  input.reserveSoc = Math.min(
    numInRange(body.reserve_soc_pct ?? 12, 5, 40, "reserve_soc_pct"), input.targetSoc);
  const saveTrip = !!body.save_trip;
  const title = body.title ? String(body.title).slice(0, 200)
    : `${input.originName} → ${input.destinationName}`;

  const vehicle = {
    connector_types: parseJson<string[]>(vehicleRow.connector_types, []),
    max_ac_power_kw: vehicleRow.max_ac_power_kw,
    max_dc_power_kw: vehicleRow.max_dc_power_kw,
    usable_battery_kwh: vehicleRow.usable_battery_kwh,
    consumption_kwh_per_100km: vehicleRow.consumption_kwh_per_100km,
    charging_curve_json: parseJson(vehicleRow.charging_curve_json, null),
  };
  // Corridor bbox only (origin/destination box expanded ~90km for routes
  // that bow outside it, e.g. Mysuru-Mangaluru via Hassan) with hard LIMITs:
  // the planner must never scan the whole pan-India station/amenity tables.
  const pad = 0.85;
  const latLo = Math.min(input.originLat, input.destinationLat) - pad;
  const latHi = Math.max(input.originLat, input.destinationLat) + pad;
  const lonLo = Math.min(input.originLon, input.destinationLon) - pad;
  const lonHi = Math.max(input.originLon, input.destinationLon) + pad;
  const [{ results: stationRows }, { results: amenityRows }] = await Promise.all([
    env.DB.prepare(
      // Pan-India registry is mostly low-power LEV/AC points; planner only
      // considers car-usable fast connectors so the LIMIT keeps useful stops.
      `SELECT * FROM charging_stations WHERE is_active = 1
       AND latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?
       AND EXISTS (SELECT 1 FROM charging_connectors c
                   WHERE c.station_id = charging_stations.id
                     AND c.connector_type IN ('CCS2','CHADEMO')
                     AND c.power_kw >= 20)
       ORDER BY confidence_score DESC LIMIT 2500`,
    ).bind(latLo, latHi, lonLo, lonHi).all<Row>(),
    env.DB.prepare(
      `SELECT * FROM amenities
       WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? LIMIT 3000`,
    ).bind(latLo, latHi, lonLo, lonHi).all<Row>(),
  ]);
  const loaded = await loadStationsWithRelations(env, stationRows);
  const stations: StationRow[] = loaded.map((x) => ({
    id: x.station.id, name: x.station.name, city: x.station.city,
    district: x.station.district, state: x.station.state,
    latitude: x.station.latitude, longitude: x.station.longitude,
    verification_status: x.station.verification_status,
    confidence_score: x.station.confidence_score,
    opening_hours: x.station.opening_hours,
    operator: operatorOut(x.operator),
    connectors: x.connectors.map((c) => ({
      id: c.id, connector_type: c.connector_type, current_type: c.current_type,
      power_kw: c.power_kw, operational_status: c.operational_status,
      availability_status: c.availability_status,
    })),
  }));
  const plan = await planTrip(input, vehicle, stations, amenityRows as AmenityRow[], {
    osrmBase: env.OSRM_BASE_URL ?? "https://router.project-osrm.org",
    elevationUrl: env.OPEN_METEO_ELEVATION_URL ?? "https://api.open-meteo.com/v1/elevation",
  });

  const remainingRange = round(
    (plan.arrivalSoc / 100) * vehicle.usable_battery_kwh /
      (vehicle.consumption_kwh_per_100km / 100), 1);
  const response: Row = {
    id: null, feasible: plan.feasible, failure_reason: plan.failureReason, title,
    origin_name: input.originName, origin_lat: input.originLat, origin_lon: input.originLon,
    destination_name: input.destinationName,
    destination_lat: input.destinationLat, destination_lon: input.destinationLon,
    start_soc_pct: input.startSoc, target_arrival_soc_pct: input.targetSoc,
    reserve_soc_pct: input.reserveSoc,
    total_distance_km: plan.totalDistanceKm,
    estimated_drive_minutes: plan.driveMinutes,
    estimated_charge_minutes: plan.chargeMinutes,
    total_trip_minutes: plan.driveMinutes + plan.chargeMinutes,
    total_energy_kwh: plan.totalEnergyKwh, arrival_soc_pct: plan.arrivalSoc,
    remaining_range_km: remainingRange, routing_source: plan.routingSource,
    elevation_adjusted: plan.elevationAdjusted, route_geojson: plan.routeGeojson,
    explanation_summary: plan.explanation, assumptions: plan.assumptions,
    limitations: plan.limitations,
    stops: plan.stops.map((s, i) => ({
      id: null, stop_order: i + 1, station_id: s.station.id,
      connector_id: s.connector.id, station_name: s.station.name,
      city: s.station.city, district: s.station.district,
      latitude: s.station.latitude, longitude: s.station.longitude,
      connector_type: s.connector.connector_type,
      rated_power_kw: s.connector.power_kw, effective_power_kw: round(s.effectiveKw, 2),
      verification_status: s.station.verification_status,
      verification_percent: s.station.audit_verdict == null ? stationVerificationPercent(s.station) : null,
      confidence_score: s.station.audit_verdict == null ? stationVerificationPercent(s.station) / 100 : null,
      is_verified: stationIsVerified(s.station),
      audit_verdict: s.station.audit_verdict ?? null,
      planner_eligible: canPlanWithStation(s.station),
      is_open_24_hours: isOpen24Hours(s.station.opening_hours),
      availability_status: s.connector.availability_status,
      distance_from_origin_km: round(s.alongKm, 2), detour_km: s.detourKm,
      arrival_soc_pct: round(s.arrivalSoc, 2), departure_soc_pct: round(s.departureSoc, 2),
      energy_added_kwh: s.energyAddedKwh, estimated_charge_minutes: s.chargeMinutes,
      selection_reason: s.reason,
      navigation_url: canNavigateToStation(s.station)
        ? navUrl(s.station.latitude, s.station.longitude, s.station.name, s.station.address, s.station.google_place_id) : null,
      trust_note: stationTrustNote(s.station),
      operator: s.station.operator,
      nearby_amenities: s.nearbyAmenities.map((a) => amenityOut(a as Row)),
      alternatives: s.alternatives, is_backup: false,
    })),
    soc_profile: plan.socProfile, is_saved: saveTrip, created_at: null,
  };
  if (!plan.feasible) return json(response);

  // Every feasible plan persists (status planned unless saved), as in FastAPI.
  const tripId = uuid();
  const now = nowIso();
  const statements = [
    env.DB.prepare(
      `INSERT INTO trips (id, user_id, vehicle_id, title, origin_name, destination_name,
        origin_lat, origin_lon, destination_lat, destination_lon, start_soc_pct,
        target_arrival_soc_pct, max_stops, preferences_json, total_distance_km,
        estimated_drive_minutes, estimated_charge_minutes, total_energy_kwh,
        arrival_soc_pct, routing_source, route_geojson, explanation_summary,
        assumptions_json, is_saved, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      tripId, user.id, vehicleRow.id, title, input.originName, input.destinationName,
      input.originLat, input.originLon, input.destinationLat, input.destinationLon,
      input.startSoc, input.targetSoc, input.maxStops,
      JSON.stringify({
        reserve_soc_pct: input.reserveSoc, max_detour_km: input.maxDetourKm,
        prefer_fast_dc: input.preferFastDc, preferred_amenities: input.preferredAmenities,
        elevation_adjusted: plan.elevationAdjusted, limitations: plan.limitations,
        soc_profile: plan.socProfile, remaining_range_km: remainingRange,
      }),
      plan.totalDistanceKm, plan.driveMinutes, plan.chargeMinutes, plan.totalEnergyKwh,
      plan.arrivalSoc, plan.routingSource, JSON.stringify(plan.routeGeojson),
      plan.explanation, JSON.stringify(plan.assumptions),
      saveTrip ? 1 : 0, saveTrip ? "saved" : "planned", now, now,
    ),
    ...plan.stops.map((s, i) =>
      env.DB.prepare(
        `INSERT INTO trip_stops (id, trip_id, stop_order, station_id, connector_id,
          station_name_snapshot, distance_from_origin_km, detour_km, arrival_soc_pct,
          departure_soc_pct, energy_added_kwh, estimated_charge_minutes,
          estimated_power_kw, selection_reason, alternatives_json, is_backup)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      ).bind(
        uuid(), tripId, i + 1, s.station.id, s.connector.id, s.station.name,
        round(s.alongKm, 2), s.detourKm, round(s.arrivalSoc, 2), round(s.departureSoc, 2),
        s.energyAddedKwh, s.chargeMinutes, round(s.effectiveKw, 2), s.reason,
        JSON.stringify(s.alternatives),
      )),
  ];
  await env.DB.batch(statements);
  if (saveTrip) await notifyTripSaved(env, user.id, tripId, title);
  response.id = tripId;
  response.created_at = now;
  response.stops = response.stops.map((s: Row, i: number) => ({ ...s, id: undefined, stop_order: i + 1 }));
  return json(response);
}

// ------------------------------------------------------------------- admin
const VERIFICATION_STATUSES = [
  "listed", "location_verified", "operational_status_verified",
  "temporarily_unavailable", "live_availability_confirmed", "unknown_or_stale",
];

function validateConnector(body: Row): Row {
  requireFields(body, ["connector_type"]);
  const type = String(body.connector_type).toUpperCase();
  if (type.length < 2 || type.length > 40) throw err(422, "Invalid connector_type.");
  const current = body.current_type ?? "DC";
  if (!["DC", "AC"].includes(current)) throw err(422, "current_type must be DC or AC.");
  return {
    connector_type: type, current_type: current,
    power_kw: body.power_kw == null ? null : numInRange(body.power_kw, 0.01, 500, "power_kw"),
    connector_count: Math.round(numInRange(body.connector_count ?? 1, 1, 50, "connector_count")),
    operational_status: ["operational", "out_of_service", "maintenance", "unknown"]
      .includes(body.operational_status) ? body.operational_status : "unknown",
    availability_status: ["available", "occupied", "unknown", "unavailable"]
      .includes(body.availability_status) ? body.availability_status : "unknown",
  };
}

async function insertConnector(env: Env, stationId: string, conn: Row): Promise<string> {
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO charging_connectors (id, station_id, connector_type, current_type, power_kw,
      connector_count, operational_status, availability_status, availability_updated_at,
      created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
  ).bind(id, stationId, conn.connector_type, conn.current_type, conn.power_kw,
         conn.connector_count, conn.operational_status, conn.availability_status, now, now).run();
  return id;
}

async function getStationOr404(env: Env, id: string): Promise<Row> {
  const station = await env.DB.prepare("SELECT * FROM charging_stations WHERE id = ?")
    .bind(id).first<Row>();
  if (!station) throw err(404, "Station not found.");
  return station;
}

async function stationResponse(env: Env, id: string, status = 200): Promise<Response> {
  const station = await getStationOr404(env, id);
  const [loaded] = await loadStationsWithRelations(env, [station]);
  return json(stationOut(loaded.station, loaded.operator, loaded.connectors), status);
}

function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
}

async function adminImportCsv(req: Request, env: Env, user: Row, url: URL): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw err(422, "CSV file is required.");
  const sourceName = url.searchParams.get("source_name") ?? "Admin CSV Import";
  const text = new TextDecoder("utf-8", { fatal: false }).decode(await file.arrayBuffer());
  const rows = parseCsv(text);
  const required = ["name", "address", "city", "district", "latitude", "longitude"];
  const headers = rows.length ? Object.keys(rows[0]) : parseCsv(text.split("\n")[0] + "\n")[0] ?? {};
  const headerNames = text.split(/\r?\n/)[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  for (const h of required)
    if (!headerNames.includes(h)) throw err(422, `Missing required CSV header: ${h}`);
  void headers;

  const result = {
    total_rows: rows.length, created_stations: 0, merged_records: 0,
    pending_review: 0, skipped_duplicates: 0,
    errors: [] as Array<{ row_number: number; error: string }>,
  };
  const { results: operators } = await env.DB.prepare("SELECT * FROM operators").all<Row>();
  const opBySlug = new Map(operators.map((o) => [o.slug, o]));

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      const lat = Number(row.latitude), lon = Number(row.longitude);
      if (!row.name || !row.city) throw new Error("name and city are required");
      if (!(lat >= INDIA.latMin && lat <= INDIA.latMax && lon >= INDIA.lonMin && lon <= INDIA.lonMax))
        throw new Error("coordinates outside India bounds");
      const sourceId = row.source_id ||
        `${row.name.toLowerCase()}_${lat.toFixed(5)}_${lon.toFixed(5)}`;
      const existing = await env.DB.prepare(
        "SELECT id FROM station_source_records WHERE source_name = ? AND source_record_id = ?",
      ).bind(sourceName, sourceId).first();
      if (existing) { result.skipped_duplicates++; continue; }

      const b = bbox(lat, lon, 0.25);
      const { results: candRows } = await env.DB.prepare(
        `SELECT s.*, o.slug AS operator_slug FROM charging_stations s
         LEFT JOIN operators o ON o.id = s.operator_id
         WHERE s.latitude BETWEEN ? AND ? AND s.longitude BETWEEN ? AND ?`,
      ).bind(b.latMin, b.latMax, b.lonMin, b.lonMax).all<Row>();
      const candidates = candRows
        .filter((s) => haversineKm(lat, lon, s.latitude, s.longitude) <= 0.25)
        .map((s) => ({
          id: s.id, name: s.name, address: s.address,
          latitude: s.latitude, longitude: s.longitude,
          operator_slug: s.operator_slug,
        }));
      const decision = dedupeDecision(
        { name: row.name, operatorName: row.operator || null, address: row.address, latitude: lat, longitude: lon },
        candidates,
      );
      const now = nowIso();
      const insertRecord = (stationId: string | null, status: string) =>
        env.DB.prepare(
          `INSERT INTO station_source_records (id, station_id, source_name, source_record_id,
            raw_name, raw_operator, raw_address, raw_latitude, raw_longitude, raw_payload,
            dedupe_status, match_score, match_breakdown, ingested_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(uuid(), stationId, sourceName, sourceId, row.name, row.operator || null,
               row.address, lat, lon, JSON.stringify(row), status,
               decision.score, JSON.stringify(decision.breakdown), now).run();

      if (decision.status === "matched" && decision.stationId) {
        await insertRecord(decision.stationId, "matched");
        await env.DB.prepare(
          "UPDATE charging_stations SET data_updated_at = ?, updated_at = ? WHERE id = ?",
        ).bind(now, now, decision.stationId).run();
        result.merged_records++;
      } else if (decision.status === "pending_review") {
        await insertRecord(decision.stationId, "pending_review");
        result.pending_review++;
      } else {
        const stationId = uuid();
        const operator = row.operator ? opBySlug.get(normalizeOperatorName(row.operator)) : undefined;
        await env.DB.prepare(
          `INSERT INTO charging_stations (id, name, operator_id, address, city, district, state,
            latitude, longitude, charging_type, opening_hours, pricing_info, pricing_verified,
            amenities_summary, official_station_url, phone, source, source_id,
            verification_status, confidence_score, last_verified_at, data_updated_at,
            is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, '[]', NULL, NULL, ?, ?,
                   'listed', 0.55, NULL, ?, 1, ?, ?)`,
        ).bind(stationId, row.name, operator?.id ?? null, row.address, row.city, row.district,
               row.state || "Karnataka", lat, lon, row.charging_type || "DC_FAST",
               row.opening_hours || null, sourceName, sourceId, now, now, now).run();
        if (row.connector_type) {
          const type = row.connector_type.toUpperCase();
          await insertConnector(env, stationId, {
            connector_type: type,
            current_type: type === "TYPE_2" || type === "BHARAT_AC_001" ? "AC" : "DC",
            power_kw: row.power_kw ? Number(row.power_kw) || null : null,
            connector_count: 1, operational_status: "unknown", availability_status: "unknown",
          });
        }
        await insertRecord(stationId, "new_station");
        result.created_stations++;
      }
    } catch (e) {
      result.errors.push({ row_number: i + 2, error: e instanceof Error ? e.message : String(e) });
    }
  }
  await audit(env, user.id, "station.csv_import", "station", sourceName, {
    total_rows: result.total_rows, created_stations: result.created_stations,
    merged_records: result.merged_records, pending_review: result.pending_review,
    skipped_duplicates: result.skipped_duplicates,
  });
  return json(result);
}

const sourceRecordOut = (r: Row) => ({
  id: r.id, station_id: r.station_id, source_name: r.source_name,
  source_record_id: r.source_record_id, raw_name: r.raw_name,
  raw_operator: r.raw_operator, raw_address: r.raw_address,
  raw_latitude: r.raw_latitude, raw_longitude: r.raw_longitude,
  dedupe_status: r.dedupe_status, match_score: r.match_score,
  match_breakdown: parseJson(r.match_breakdown, null), ingested_at: r.ingested_at,
});

// ------------------------------------------------------------------ router
async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const method = req.method;

  if (path === "/" && method === "GET")
    return json({
      name: "ChargeWise API", status: "running", api_base: "/api/v1",
      health: "/health", docs: "/docs",
    });
  if (path === "/health" && method === "GET") {
    let dbOk = false;
    try {
      await env.DB.prepare("SELECT 1").first();
      dbOk = true;
    } catch { dbOk = false; }
    return json({
      status: dbOk ? "ok" : "degraded",
      // Legacy keys kept for monitors; values now reflect D1.
      postgres: dbOk, postgis: dbOk, firestore_client: dbOk,
      d1: dbOk, db_error: dbOk ? null : "D1 unavailable",
      environment: env.APP_ENV ?? "production",
    });
  }
  if (!path.startsWith("/api/v1")) throw err(404, "Not found.");
  enforceRateLimit(req);
  const p = path.slice("/api/v1".length) || "/";
  const seg = p.split("/").filter(Boolean);

  // ---- public
  if (method === "GET" && p === "/stations") return listStations(env, url);
  if (method === "GET" && p === "/stations/regions") return stationRegions(env);
  if (method === "GET" && p === "/stations/nearby") return nearbyStations(env, url);
  if (method === "GET" && seg[0] === "stations" && seg.length === 2)
    return stationDetail(env, uuidParam(seg[1]));
  if (method === "GET" && p === "/operators") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM operators ORDER BY name LIMIT 500").all<Row>();
    return json(results.map(operatorOut), 200, PUBLIC_CACHE);
  }
  if (method === "GET" && seg[0] === "operators" && seg.length === 2) {
    const op = await env.DB.prepare("SELECT * FROM operators WHERE id = ?")
      .bind(uuidParam(seg[1])).first<Row>();
    if (!op) throw err(404, "Operator not found.");
    return json(operatorOut(op), 200, PUBLIC_CACHE);
  }
  if (method === "GET" && p === "/amenities/nearby") {
    const lat = numInRange(url.searchParams.get("lat"), -90, 90, "lat");
    const lon = numInRange(url.searchParams.get("lon"), -180, 180, "lon");
    const radius = Math.min(50, Math.max(0.1, Number(url.searchParams.get("radius_km") ?? 4) || 4));
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
    const near = await nearbyAmenities(env, lat, lon, radius, url.searchParams.get("category"), limit);
    return json(near.map((x) => amenityOut(x.a, x.d)), 200, PUBLIC_CACHE);
  }
  if (method === "GET" && p === "/vehicles/catalog") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM ev_vehicle_catalog ORDER BY manufacturer, model, variant LIMIT 500",
    ).all<Row>();
    return json(results.map(catalogOut), 200, PUBLIC_CACHE);
  }
  if (method === "GET" && p === "/analytics/overview") return analyticsOverview(env);

  // ---- admin (checked before user routes; requireAdmin implies requireUser)
  if (seg[0] === "admin") {
    const { user } = await requireAdmin(req, env);
    return adminRoute(req, env, user, method, p, seg, url);
  }

  // ---- authenticated user routes
  const { user, claims } = await requireUser(req, env);

  if (p === "/users/me" && method === "GET") return json(userOut(user));
  if (p === "/users/me" && method === "PATCH") {
    const body = await bodyJson(req);
    const updates: Row = {};
    if (body.display_name !== undefined) {
      const v = String(body.display_name).trim();
      if (!v || v.length > 120) throw err(422, "Invalid display_name.");
      updates.display_name = v;
    }
    if (body.phone !== undefined) {
      const v = body.phone === null ? null : String(body.phone).trim().slice(0, 32) || null;
      updates.phone = v;
    }
    const now = nowIso();
    if (Object.keys(updates).length) {
      const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
      await env.DB.prepare(`UPDATE users SET ${sets}, updated_at = ? WHERE id = ?`)
        .bind(...Object.values(updates), now, user.id).run();
    }
    const fresh = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first<Row>();
    return json(userOut(fresh!));
  }
  if (p === "/users/me" && method === "DELETE") {
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    await deleteFirebaseAuthUser(env, claims.sub);
    return new Response(null, { status: 204 });
  }
  if (p === "/users/me/preferences" && method === "GET") {
    const row = await env.DB.prepare(
      "SELECT * FROM user_preferences WHERE user_id = ?").bind(user.id).first<Row>();
    const prefs = row ? parseJson(row.preferences_json, defaultPreferences()) : defaultPreferences();
    return json({ ...prefs, updatedAt: row?.updated_at ?? null, firestoreAvailable: true });
  }
  if (p === "/users/me/preferences" && method === "PATCH") {
    const prefs = validatePreferences(await bodyJson(req));
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO user_preferences (user_id, preferences_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET preferences_json = excluded.preferences_json,
         updated_at = excluded.updated_at`,
    ).bind(user.id, JSON.stringify(prefs), now).run();
    return json({ ...prefs, updatedAt: now, firestoreAvailable: true });
  }

  if (p === "/notifications" && method === "GET") {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
    const unreadOnly = url.searchParams.get("unread_only") === "true";
    const cursor = url.searchParams.get("cursor");
    let sql = "SELECT * FROM notifications WHERE user_id = ?";
    const params: unknown[] = [user.id];
    if (unreadOnly) sql += " AND read = 0";
    if (cursor) {
      const cursorRow = await env.DB.prepare(
        "SELECT created_at FROM notifications WHERE id = ? AND user_id = ?",
      ).bind(cursor, user.id).first<Row>();
      if (cursorRow) { sql += " AND created_at < ?"; params.push(cursorRow.created_at); }
    }
    const { results } = await env.DB.prepare(
      sql + " ORDER BY created_at DESC LIMIT ?").bind(...params, limit + 1).all<Row>();
    const items = results.slice(0, limit);
    return json({
      items: items.map(notificationOut),
      nextCursor: results.length > limit ? items[items.length - 1].id : null,
      firestoreAvailable: true,
    });
  }
  if (p === "/notifications/read-all" && method === "PATCH") {
    const { results } = await env.DB.prepare(
      "SELECT id FROM notifications WHERE user_id = ? AND read = 0 LIMIT 200",
    ).bind(user.id).all<Row>();
    const ids = results.map((r) => r.id);
    for (let i = 0; i < ids.length; i += D1_IN_CHUNK) {
      const chunk = ids.slice(i, i + D1_IN_CHUNK);
      await env.DB.prepare(
        `UPDATE notifications SET read = 1 WHERE id IN (${chunk.map(() => "?").join(",")})`,
      ).bind(...chunk).run();
    }
    return json({ updated: results.length });
  }
  if (seg[0] === "notifications" && seg.length === 2 && method === "PATCH") {
    const body = await bodyJson(req);
    if (typeof body.read !== "boolean") throw err(422, "Field 'read' is required.");
    const existing = await env.DB.prepare(
      "SELECT * FROM notifications WHERE id = ? AND user_id = ?",
    ).bind(seg[1], user.id).first<Row>();
    if (!existing) throw err(404, "Notification not found.");
    await env.DB.prepare("UPDATE notifications SET read = ? WHERE id = ?")
      .bind(body.read ? 1 : 0, seg[1]).run();
    return json(notificationOut({ ...existing, read: body.read ? 1 : 0 }));
  }
  if (p === "/activity" && method === "GET") {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20));
    const cursor = url.searchParams.get("cursor");
    let sql = "SELECT * FROM activity WHERE user_id = ?";
    const params: unknown[] = [user.id];
    if (cursor) {
      const cursorRow = await env.DB.prepare(
        "SELECT created_at FROM activity WHERE id = ? AND user_id = ?",
      ).bind(cursor, user.id).first<Row>();
      if (cursorRow) { sql += " AND created_at < ?"; params.push(cursorRow.created_at); }
    }
    const { results } = await env.DB.prepare(
      sql + " ORDER BY created_at DESC LIMIT ?").bind(...params, limit + 1).all<Row>();
    const items = results.slice(0, limit);
    return json({
      items: items.map(activityOut),
      nextCursor: results.length > limit ? items[items.length - 1].id : null,
      firestoreAvailable: true,
    });
  }

  // ---- vehicles
  if (p === "/vehicles" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT * FROM vehicles WHERE user_id = ?
       ORDER BY is_default DESC, created_at DESC`,
    ).bind(user.id).all<Row>();
    return json(results.map(vehicleOut));
  }
  if (p === "/vehicles" && method === "POST") {
    const body = await bodyJson(req);
    const data = validateVehicle(body, false);
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM vehicles WHERE user_id = ?").bind(user.id).first<Row>();
    const isDefault = data.is_default || (count?.n ?? 0) === 0;
    const now = nowIso();
    const id = uuid();
    const statements = [];
    if (isDefault)
      statements.push(env.DB.prepare(
        "UPDATE vehicles SET is_default = 0 WHERE user_id = ?").bind(user.id));
    statements.push(env.DB.prepare(
      `INSERT INTO vehicles (id, user_id, nickname, manufacturer, model, variant, model_year,
        battery_capacity_kwh, usable_battery_kwh, consumption_kwh_per_100km, connector_types,
        max_ac_power_kw, max_dc_power_kw, charging_curve_json, specs_source, is_default,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, user.id, data.nickname, data.manufacturer, data.model, data.variant,
           data.model_year, data.battery_capacity_kwh, data.usable_battery_kwh,
           data.consumption_kwh_per_100km, JSON.stringify(data.connector_types),
           data.max_ac_power_kw, data.max_dc_power_kw,
           data.charging_curve_json ? JSON.stringify(data.charging_curve_json) : null,
           data.specs_source ?? "user_entered", isDefault ? 1 : 0, now, now));
    await env.DB.batch(statements);
    return json(vehicleOut(await getOwnedVehicle(env, user.id, id)), 201);
  }
  if (seg[0] === "vehicles" && seg.length === 2) {
    const vehicleId = uuidParam(seg[1]);
    if (method === "GET") return json(vehicleOut(await getOwnedVehicle(env, user.id, vehicleId)));
    if (method === "PATCH") {
      const existing = await getOwnedVehicle(env, user.id, vehicleId);
      const body = await bodyJson(req);
      const data = validateVehicle(body, true, {
        ...existing, connector_types: parseJson(existing.connector_types, []),
      });
      const updates: Row = { ...data };
      if (updates.connector_types) updates.connector_types = JSON.stringify(updates.connector_types);
      if ("charging_curve_json" in updates)
        updates.charging_curve_json = updates.charging_curve_json
          ? JSON.stringify(updates.charging_curve_json) : null;
      if ("is_default" in updates) updates.is_default = updates.is_default ? 1 : 0;
      const now = nowIso();
      const statements = [];
      if (updates.is_default === 1)
        statements.push(env.DB.prepare(
          "UPDATE vehicles SET is_default = 0 WHERE user_id = ? AND id != ?")
          .bind(user.id, vehicleId));
      if (Object.keys(updates).length) {
        const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
        statements.push(env.DB.prepare(
          `UPDATE vehicles SET ${sets}, updated_at = ? WHERE id = ? AND user_id = ?`,
        ).bind(...Object.values(updates), now, vehicleId, user.id));
      }
      if (statements.length) await env.DB.batch(statements);
      return json(vehicleOut(await getOwnedVehicle(env, user.id, vehicleId)));
    }
    if (method === "DELETE") {
      const existing = await getOwnedVehicle(env, user.id, vehicleId);
      await env.DB.prepare("DELETE FROM vehicles WHERE id = ? AND user_id = ?")
        .bind(vehicleId, user.id).run();
      if (existing.is_default) {
        const next = await env.DB.prepare(
          `SELECT id FROM vehicles WHERE user_id = ?
           ORDER BY is_default DESC, created_at DESC LIMIT 1`,
        ).bind(user.id).first<Row>();
        if (next)
          await env.DB.prepare("UPDATE vehicles SET is_default = 1 WHERE id = ?")
            .bind(next.id).run();
      }
      return new Response(null, { status: 204 });
    }
  }

  // ---- trips
  if (p === "/trips/plan" && method === "POST") return planTripRoute(req, env, user);
  if (p === "/trips" && method === "GET") {
    const savedOnly = url.searchParams.get("saved_only") === "true";
    const limit = Math.min(100, Math.max(1,
      Math.floor(Number(url.searchParams.get("limit") ?? 50)) || 50));
    const { results } = await env.DB.prepare(
      `SELECT * FROM trips WHERE user_id = ? ${savedOnly ? "AND is_saved = 1" : ""}
       ORDER BY created_at DESC LIMIT ?`,
    ).bind(user.id, limit).all<Row>();
    return json(results.map(tripSummaryOut));
  }
  if (seg[0] === "trips" && seg.length === 2) {
    const tripId = uuidParam(seg[1]);
    const trip = await env.DB.prepare("SELECT * FROM trips WHERE id = ? AND user_id = ?")
      .bind(tripId, user.id).first<Row>();
    if (!trip) throw err(404, "Trip not found.");
    if (method === "GET") return json(await tripDetailOut(env, trip));
    if (method === "PATCH") {
      const body = await bodyJson(req);
      const updates: Row = {};
      if (body.title !== undefined) {
        const v = String(body.title).trim();
        if (!v || v.length > 200) throw err(422, "Invalid title.");
        updates.title = v;
      }
      if (body.status !== undefined) updates.status = String(body.status).slice(0, 32);
      let becameSaved = false;
      if (body.is_saved !== undefined) {
        updates.is_saved = body.is_saved ? 1 : 0;
        if (body.is_saved && !trip.is_saved) {
          becameSaved = true;
          if (trip.status === "planned" && updates.status === undefined)
            updates.status = "saved";
        }
      }
      if (Object.keys(updates).length) {
        const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
        await env.DB.prepare(`UPDATE trips SET ${sets}, updated_at = ? WHERE id = ?`)
          .bind(...Object.values(updates), nowIso(), tripId).run();
      }
      const fresh = await env.DB.prepare("SELECT * FROM trips WHERE id = ?")
        .bind(tripId).first<Row>();
      if (becameSaved) await notifyTripSaved(env, user.id, tripId, fresh!.title);
      return json(tripSummaryOut(fresh!));
    }
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM trips WHERE id = ? AND user_id = ?")
        .bind(tripId, user.id).run();
      return new Response(null, { status: 204 });
    }
  }

  throw err(404, "Not found.");
}

async function adminRoute(req: Request, env: Env, user: Row, method: string,
                          p: string, seg: string[], url: URL): Promise<Response> {
  if (p === "/admin/operators" && method === "POST") {
    const body = await bodyJson(req);
    requireFields(body, ["slug", "name"]);
    const slug = String(body.slug);
    if (slug.length < 2 || slug.length > 64) throw err(422, "Invalid slug.");
    const existing = await env.DB.prepare("SELECT id FROM operators WHERE slug = ?")
      .bind(slug).first();
    if (existing) throw err(409, "Operator slug already exists.");
    const id = uuid();
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO operators (id, slug, name, official_website, android_app_url, ios_app_url,
        support_phone, support_email, payment_information, reservation_support,
        api_or_ocpi_information, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, slug, String(body.name), body.official_website ?? null,
           body.android_app_url ?? null, body.ios_app_url ?? null,
           body.support_phone ?? null, body.support_email ?? null,
           body.payment_information ?? null, body.reservation_support ?? "unknown",
           body.api_or_ocpi_information ?? null, now, now).run();
    await audit(env, user.id, "operator.create", "operator", id, { slug });
    const op = await env.DB.prepare("SELECT * FROM operators WHERE id = ?").bind(id).first<Row>();
    return json(operatorOut(op), 201);
  }

  if (p === "/admin/stations" && method === "POST") {
    const body = await bodyJson(req);
    requireFields(body, ["name", "address", "city", "district", "latitude", "longitude", "source_id"]);
    const lat = numInRange(body.latitude, INDIA.latMin, INDIA.latMax, "latitude");
    const lon = numInRange(body.longitude, INDIA.lonMin, INDIA.lonMax, "longitude");
    const verification = body.verification_status ?? "location_verified";
    if (!VERIFICATION_STATUSES.includes(verification))
      throw err(422, "Invalid verification_status.");
    const connectors = Array.isArray(body.connectors) ? body.connectors.map(validateConnector) : [];
    const id = uuid();
    const now = nowIso();
    const source = body.source ?? "Admin Entry";
    await env.DB.prepare(
      `INSERT INTO charging_stations (id, name, operator_id, address, city, district, state,
        latitude, longitude, charging_type, opening_hours, pricing_info, pricing_verified,
        amenities_summary, official_station_url, phone, source, source_id,
        verification_status, confidence_score, last_verified_at, data_updated_at,
        is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).bind(
      id, String(body.name), body.operator_id ?? null, String(body.address),
      String(body.city), String(body.district), body.state ?? "Karnataka", lat, lon,
      body.charging_type ?? "DC_FAST", body.opening_hours ?? null,
      body.pricing_verified ? body.pricing_info ?? null : null,
      body.pricing_verified ? 1 : 0,
      JSON.stringify(Array.isArray(body.amenities_summary) ? body.amenities_summary : []),
      body.official_station_url ?? null, body.phone ?? null, source, String(body.source_id),
      verification, verification === "listed" ? 0.55 : 0.85,
      verification === "listed" ? null : now, now, now, now,
    ).run();
    for (const conn of connectors) await insertConnector(env, id, conn);
    await env.DB.prepare(
      `INSERT INTO station_source_records (id, station_id, source_name, source_record_id,
        raw_name, raw_operator, raw_address, raw_latitude, raw_longitude, raw_payload,
        dedupe_status, match_score, match_breakdown, ingested_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'matched', 1.0, NULL, ?)`,
    ).bind(uuid(), id, source, String(body.source_id), String(body.name),
           String(body.address), lat, lon, JSON.stringify(body), now).run();
    await audit(env, user.id, "station.create", "station", id, { source_id: body.source_id });
    return stationResponse(env, id, 201);
  }

  if (seg[1] === "stations" && seg.length === 3 && method === "PATCH") {
    const id = uuidParam(seg[2]);
    await getStationOr404(env, id);
    const body = await bodyJson(req);
    const allowed = ["name", "operator_id", "address", "city", "district", "state",
      "opening_hours", "pricing_info", "pricing_verified", "amenities_summary",
      "official_station_url", "phone", "is_active"];
    const updates: Row = {};
    for (const f of allowed) {
      if (!(f in body)) continue;
      updates[f] = f === "amenities_summary" ? JSON.stringify(body[f] ?? [])
        : f === "pricing_verified" || f === "is_active" ? (body[f] ? 1 : 0)
        : body[f];
    }
    const now = nowIso();
    if (Object.keys(updates).length) {
      const sets = Object.keys(updates).map((k) => `${k} = ?`).join(", ");
      await env.DB.prepare(
        `UPDATE charging_stations SET ${sets}, data_updated_at = ?, updated_at = ? WHERE id = ?`,
      ).bind(...Object.values(updates), now, now, id).run();
    }
    await audit(env, user.id, "station.update", "station", id, body);
    return stationResponse(env, id);
  }

  if (seg[1] === "stations" && seg.length === 4 && seg[3] === "connectors" && method === "POST") {
    const id = uuidParam(seg[2]);
    await getStationOr404(env, id);
    const conn = validateConnector(await bodyJson(req));
    const connId = await insertConnector(env, id, conn);
    await audit(env, user.id, "connector.create", "connector", connId, { station_id: id });
    const row = await env.DB.prepare("SELECT * FROM charging_connectors WHERE id = ?")
      .bind(connId).first<Row>();
    return json(connectorOut(row!), 201);
  }

  if (seg[1] === "stations" && seg.length === 4 && seg[3] === "verify" && method === "POST") {
    const id = uuidParam(seg[2]);
    const station = await getStationOr404(env, id);
    const body = await bodyJson(req);
    requireFields(body, ["verification_status"]);
    if (!VERIFICATION_STATUSES.includes(body.verification_status))
      throw err(422, "Invalid verification_status.");
    const now = nowIso();
    const confidence = body.confidence_score == null ? station.confidence_score
      : numInRange(body.confidence_score, 0, 1, "confidence_score");
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE charging_stations SET verification_status = ?, confidence_score = ?,
         last_verified_at = ?, data_updated_at = ?, updated_at = ? WHERE id = ?`,
      ).bind(body.verification_status, confidence, now, now, now, id),
      env.DB.prepare(
        `INSERT INTO station_verification_logs
         (id, station_id, previous_status, new_status, notes, verified_by_user_id, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(uuid(), id, station.verification_status, body.verification_status,
             body.notes ? String(body.notes).slice(0, 500) : null, user.id, now),
    ]);
    await audit(env, user.id, "station.verify", "station", id, {
      from: station.verification_status, to: body.verification_status, notes: body.notes ?? null,
    });
    return stationResponse(env, id);
  }

  if (p === "/admin/amenities" && method === "POST") {
    const body = await bodyJson(req);
    requireFields(body, ["name", "category", "latitude", "longitude"]);
    const categories = ["restaurant", "cafe", "hotel", "washroom", "shopping", "hospital", "fuel", "parking"];
    if (!categories.includes(body.category)) throw err(422, "Invalid category.");
    const id = uuid();
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO amenities (id, name, category, address, city, latitude, longitude,
        opening_hours, rating, family_friendly_tags, source, source_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).bind(id, String(body.name), body.category, body.address ?? null, body.city ?? null,
           numInRange(body.latitude, -90, 90, "latitude"),
           numInRange(body.longitude, -180, 180, "longitude"),
           body.opening_hours ?? null,
           body.rating == null ? null : numInRange(body.rating, 0, 5, "rating"),
           JSON.stringify(Array.isArray(body.family_friendly_tags) ? body.family_friendly_tags : []),
           body.source ?? "Admin Verified", now, now).run();
    await audit(env, user.id, "amenity.create", "amenity", id, { name: body.name });
    const row = await env.DB.prepare("SELECT * FROM amenities WHERE id = ?").bind(id).first<Row>();
    return json(amenityOut(row!), 201);
  }

  if (p === "/admin/import-csv" && method === "POST")
    return adminImportCsv(req, env, user, url);

  if (p === "/admin/duplicates" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT * FROM station_source_records WHERE dedupe_status = 'pending_review'
       ORDER BY ingested_at DESC`,
    ).all<Row>();
    return json(results.map(sourceRecordOut));
  }

  if (seg[1] === "duplicates" && seg.length === 4 && seg[3] === "resolve" && method === "POST") {
    const recordId = uuidParam(seg[2]);
    const record = await env.DB.prepare("SELECT * FROM station_source_records WHERE id = ?")
      .bind(recordId).first<Row>();
    if (!record) throw err(404, "Source record not found.");
    const body = await bodyJson(req);
    requireFields(body, ["action"]);
    const now = nowIso();
    if (body.action === "merge_into_station") {
      const target = body.target_station_id ?? record.station_id;
      if (!target) throw err(422, "target_station_id is required to merge.");
      await getStationOr404(env, uuidParam(String(target)));
      await env.DB.prepare(
        "UPDATE station_source_records SET station_id = ?, dedupe_status = 'matched' WHERE id = ?",
      ).bind(target, recordId).run();
    } else if (body.action === "reject_duplicate") {
      await env.DB.prepare(
        "UPDATE station_source_records SET dedupe_status = 'rejected_duplicate' WHERE id = ?",
      ).bind(recordId).run();
    } else if (body.action === "create_new_station") {
      if (record.raw_latitude == null || record.raw_longitude == null)
        throw err(422, "Record has no coordinates to create a station.");
      const payload = parseJson<Row>(record.raw_payload, {});
      const stationId = uuid();
      await env.DB.prepare(
        `INSERT INTO charging_stations (id, name, operator_id, address, city, district, state,
          latitude, longitude, charging_type, opening_hours, pricing_info, pricing_verified,
          amenities_summary, official_station_url, phone, source, source_id,
          verification_status, confidence_score, last_verified_at, data_updated_at,
          is_active, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'DC_FAST', NULL, NULL, 0, '[]', NULL, NULL,
                 ?, ?, 'listed', 0.55, NULL, ?, 1, ?, ?)`,
      ).bind(stationId, record.raw_name ?? "Unnamed Station", record.raw_address ?? "",
             payload.city ?? "Unknown", payload.district ?? "Unknown",
             payload.state ?? "Karnataka", record.raw_latitude, record.raw_longitude,
             record.source_name, record.source_record_id, now, now, now).run();
      await env.DB.prepare(
        "UPDATE station_source_records SET station_id = ?, dedupe_status = 'new_station' WHERE id = ?",
      ).bind(stationId, recordId).run();
    } else {
      throw err(422, "Invalid action.");
    }
    await audit(env, user.id, "dedupe.resolve", "source_record", recordId,
                { action: body.action, notes: body.notes ?? null });
    const fresh = await env.DB.prepare("SELECT * FROM station_source_records WHERE id = ?")
      .bind(recordId).first<Row>();
    return json(sourceRecordOut(fresh!));
  }

  if (p === "/admin/data-quality" && method === "GET") {
    const staleCutoff = new Date(Date.now() - 180 * 86400_000).toISOString();
    const [breakdown, counts] = await Promise.all([
      env.DB.prepare(
        `SELECT verification_status AS k, COUNT(*) AS n FROM charging_stations
         GROUP BY verification_status`).all<Row>(),
      env.DB.prepare(`SELECT
          (SELECT COUNT(*) FROM charging_stations) AS total,
          (SELECT COUNT(*) FROM charging_stations WHERE is_active = 1) AS active,
          (SELECT COUNT(*) FROM charging_connectors) AS connectors,
          (SELECT COUNT(*) FROM operators) AS operators,
          (SELECT COUNT(*) FROM amenities) AS amenities,
          (SELECT COUNT(*) FROM charging_stations
            WHERE COALESCE(last_verified_at, data_updated_at, updated_at) < ?) AS stale,
          (SELECT COUNT(*) FROM charging_stations WHERE opening_hours IS NULL) AS missing_hours,
          (SELECT COUNT(*) FROM charging_stations WHERE pricing_verified = 0) AS unverified_pricing,
          (SELECT COUNT(*) FROM station_source_records WHERE dedupe_status = 'pending_review') AS pending,
          (SELECT COUNT(*) FROM sync_outbox WHERE status = 'failed') AS failed_outbox`,
      ).bind(staleCutoff).first<Row>(),
    ]);
    const verification: Record<string, number> = {};
    for (const s of VERIFICATION_STATUSES) verification[s] = 0;
    for (const r of breakdown.results) verification[r.k] = r.n;
    return json({
      total_stations: counts?.total ?? 0, active_stations: counts?.active ?? 0,
      total_connectors: counts?.connectors ?? 0, total_operators: counts?.operators ?? 0,
      total_amenities: counts?.amenities ?? 0, verification_breakdown: verification,
      stale_stations_count: counts?.stale ?? 0,
      missing_opening_hours_count: counts?.missing_hours ?? 0,
      unverified_pricing_count: counts?.unverified_pricing ?? 0,
      pending_duplicate_reviews: counts?.pending ?? 0,
      failed_outbox_events: counts?.failed_outbox ?? 0,
    });
  }

  if (p === "/admin/audit-logs" && method === "GET") {
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
    const { results } = await env.DB.prepare(
      "SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?").bind(limit).all<Row>();
    return json(results.map((r) => ({
      id: r.id, actor_user_id: r.actor_user_id, action: r.action,
      entity_type: r.entity_type, entity_id: r.entity_id,
      details: parseJson(r.details, {}), created_at: r.created_at,
    })));
  }

  throw err(404, "Not found.");
}

const PUBLIC_GET_PATHS = [
  "/api/v1/stations", "/api/v1/stations/regions", "/api/v1/stations/nearby",
  "/api/v1/operators", "/api/v1/vehicles/catalog", "/api/v1/analytics/overview",
  "/api/v1/amenities/nearby",
];

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors });
    // Edge-cache public GETs so repeat views cost zero D1 rows-read, and
    // serve the last good copy if D1 is unavailable (quota/outage).
    const url = new URL(req.url);
    const cacheable = req.method === "GET" && !req.headers.get("Authorization")
      && PUBLIC_GET_PATHS.some((p) => url.pathname === p);
    let cache: Cache | null = null;
    try { cache = cacheable ? caches.default : null; } catch { cache = null; }
    const cacheKey = cacheable ? new Request(url.toString(), { method: "GET" }) : null;
    let stale: Response | null = null;
    if (cache && cacheKey) {
      try {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const age = Date.now() - Number(hit.headers.get("x-cached-at") ?? 0);
          if (age < 5 * 60_000) return hit;
          stale = hit;
        }
      } catch { cache = null; }
    }
    let runtimeEnv = env;
    try {
      // Staging is fail-closed: it must use the shared PostgreSQL database.
      // Production continues using its existing D1 binding until cutover approval.
      if (env.APP_ENV === "staging") {
        if (!env.HYPERDRIVE) throw new Error("Staging requires the HYPERDRIVE binding.");
        const { database } = await connectPostgres(env.HYPERDRIVE.connectionString);
        runtimeEnv = { ...env, DB: database as unknown as D1Database };
      }
      const res = await route(req, runtimeEnv);
      if (cache && cacheKey && res.status === 200) {
        const toStore = new Response(res.clone().body, res);
        toStore.headers.set("x-cached-at", String(Date.now()));
        toStore.headers.set("Cache-Control", "public, max-age=86400");
        ctx.waitUntil(cache.put(cacheKey, toStore));
      } else if (stale && res.status >= 500) {
        return stale;
      }
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (e) {
      if (stale && !(e instanceof HttpError)) return stale;
      const msg = e instanceof Error ? e.message : String(e);
      const quota = /exceeded D1|row read limit|row write limit/i.test(msg);
      const sharedDatabaseUnavailable = env.APP_ENV === "staging";
      const status = e instanceof HttpError ? e.status : (quota || sharedDatabaseUnavailable) ? 503 : 500;
      const detail = e instanceof HttpError
        ? e.detail
        : quota
          ? "Station data is temporarily unavailable (daily free-tier data limit reached). Please retry after 5:30 AM IST."
          : sharedDatabaseUnavailable
            ? "The shared database is temporarily unavailable. Please retry."
            : "An internal server error occurred. Please retry.";
      if (status === 500) console.error("Unhandled error:", e);
      return new Response(JSON.stringify({ detail }), {
        status,
        headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", ...cors },
      });
    }
  },
};
