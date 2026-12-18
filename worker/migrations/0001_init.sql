-- ChargeWise D1 schema: port of backend Postgres/PostGIS schema (13 tables)
-- minus PostGIS `location` columns, plus D1-native tables that replace
-- Firestore (user_preferences, notifications, activity).
-- Types: UUID->TEXT, JSONB->TEXT, Boolean->INTEGER 0/1, DateTime->TEXT ISO-8601,
-- Float/Numeric->REAL.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  account_status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid);

CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  official_website TEXT,
  android_app_url TEXT,
  ios_app_url TEXT,
  support_phone TEXT,
  support_email TEXT,
  payment_information TEXT,
  reservation_support TEXT NOT NULL DEFAULT 'unknown',
  api_or_ocpi_information TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS charging_stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  district TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Karnataka',
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  charging_type TEXT NOT NULL DEFAULT 'MIXED',
  opening_hours TEXT,
  pricing_info TEXT,
  pricing_verified INTEGER NOT NULL DEFAULT 0,
  amenities_summary TEXT NOT NULL DEFAULT '[]',
  official_station_url TEXT,
  phone TEXT,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'listed',
  confidence_score REAL NOT NULL DEFAULT 0.5,
  last_verified_at TEXT,
  data_updated_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stations_active_conf ON charging_stations(is_active, confidence_score DESC);
CREATE INDEX IF NOT EXISTS idx_stations_lat_lon ON charging_stations(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_stations_state ON charging_stations(state);
CREATE INDEX IF NOT EXISTS idx_stations_city ON charging_stations(city);
CREATE INDEX IF NOT EXISTS idx_stations_operator ON charging_stations(operator_id);
CREATE INDEX IF NOT EXISTS idx_stations_verification ON charging_stations(verification_status);

CREATE TABLE IF NOT EXISTS charging_connectors (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES charging_stations(id) ON DELETE CASCADE,
  connector_type TEXT NOT NULL,
  current_type TEXT NOT NULL DEFAULT 'DC',
  power_kw REAL,
  connector_count INTEGER NOT NULL DEFAULT 1,
  operational_status TEXT NOT NULL DEFAULT 'unknown',
  availability_status TEXT NOT NULL DEFAULT 'unknown',
  availability_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connectors_station ON charging_connectors(station_id);
CREATE INDEX IF NOT EXISTS idx_connectors_type ON charging_connectors(connector_type);

CREATE TABLE IF NOT EXISTS station_source_records (
  id TEXT PRIMARY KEY,
  station_id TEXT REFERENCES charging_stations(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  raw_name TEXT,
  raw_operator TEXT,
  raw_address TEXT,
  raw_latitude REAL,
  raw_longitude REAL,
  raw_payload TEXT NOT NULL DEFAULT '{}',
  dedupe_status TEXT NOT NULL DEFAULT 'matched',
  match_score REAL,
  match_breakdown TEXT,
  ingested_at TEXT NOT NULL,
  UNIQUE(source_name, source_record_id)
);
CREATE INDEX IF NOT EXISTS idx_source_records_status ON station_source_records(dedupe_status, ingested_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_records_station ON station_source_records(station_id);

CREATE TABLE IF NOT EXISTS station_verification_logs (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES charging_stations(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  notes TEXT,
  verified_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  verified_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ev_vehicle_catalog (
  id TEXT PRIMARY KEY,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  variant TEXT NOT NULL,
  model_year INTEGER NOT NULL,
  battery_capacity_kwh REAL NOT NULL,
  usable_battery_kwh REAL NOT NULL,
  consumption_kwh_per_100km REAL NOT NULL,
  connector_types TEXT NOT NULL DEFAULT '[]',
  max_ac_power_kw REAL NOT NULL,
  max_dc_power_kw REAL NOT NULL,
  charging_curve_json TEXT,
  specs_source TEXT NOT NULL DEFAULT 'oem_verified',
  specs_notes TEXT
);

CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  variant TEXT NOT NULL,
  model_year INTEGER NOT NULL,
  battery_capacity_kwh REAL NOT NULL CHECK (battery_capacity_kwh > 0),
  usable_battery_kwh REAL NOT NULL CHECK (usable_battery_kwh > 0 AND usable_battery_kwh <= battery_capacity_kwh),
  consumption_kwh_per_100km REAL NOT NULL CHECK (consumption_kwh_per_100km > 0),
  connector_types TEXT NOT NULL DEFAULT '[]',
  max_ac_power_kw REAL NOT NULL CHECK (max_ac_power_kw >= 0),
  max_dc_power_kw REAL NOT NULL CHECK (max_dc_power_kw >= 0),
  charging_curve_json TEXT,
  specs_source TEXT NOT NULL DEFAULT 'user_entered',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vehicles_user ON vehicles(user_id, is_default DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS amenities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  address TEXT,
  city TEXT,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  opening_hours TEXT,
  rating REAL,
  family_friendly_tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'OpenStreetMap',
  source_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_amenities_lat_lon ON amenities(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_amenities_category ON amenities(category);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  origin_name TEXT NOT NULL,
  destination_name TEXT NOT NULL,
  origin_lat REAL NOT NULL,
  origin_lon REAL NOT NULL,
  destination_lat REAL NOT NULL,
  destination_lon REAL NOT NULL,
  start_soc_pct REAL NOT NULL,
  target_arrival_soc_pct REAL NOT NULL,
  max_stops INTEGER,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  total_distance_km REAL NOT NULL,
  estimated_drive_minutes INTEGER NOT NULL,
  estimated_charge_minutes INTEGER NOT NULL,
  total_energy_kwh REAL NOT NULL,
  arrival_soc_pct REAL NOT NULL,
  routing_source TEXT NOT NULL DEFAULT 'osrm_live',
  route_geojson TEXT NOT NULL DEFAULT '{}',
  explanation_summary TEXT NOT NULL,
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  is_saved INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS trip_stops (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_order INTEGER NOT NULL,
  station_id TEXT REFERENCES charging_stations(id) ON DELETE SET NULL,
  connector_id TEXT REFERENCES charging_connectors(id) ON DELETE SET NULL,
  station_name_snapshot TEXT NOT NULL,
  distance_from_origin_km REAL NOT NULL,
  detour_km REAL NOT NULL DEFAULT 0,
  arrival_soc_pct REAL NOT NULL,
  departure_soc_pct REAL NOT NULL,
  energy_added_kwh REAL NOT NULL,
  estimated_charge_minutes INTEGER NOT NULL,
  estimated_power_kw REAL NOT NULL,
  selection_reason TEXT NOT NULL,
  alternatives_json TEXT NOT NULL DEFAULT '[]',
  is_backup INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_trip_stops_trip ON trip_stops(trip_id, stop_order);

-- Kept for parity with admin data-quality failed_outbox_events; in the D1
-- design notifications/activity are written directly, so rows here are only
-- created if a direct write needs retry bookkeeping.
CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  target_system TEXT NOT NULL DEFAULT 'd1',
  idempotency_key TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  dispatched_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON sync_outbox(status, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- Firestore replacements -------------------------------------------------
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  read INTEGER NOT NULL DEFAULT 0,
  related_entity_id TEXT,
  deep_link TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  related_entity_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity(user_id, created_at DESC);
