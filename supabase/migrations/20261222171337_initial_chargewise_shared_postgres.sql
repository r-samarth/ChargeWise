-- ChargeWise shared PostgreSQL baseline.
-- Targeted to the isolated chargewise-platform Supabase project.
-- Firebase remains the identity provider; Supabase Auth is not enabled for app users.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE users (
  id uuid PRIMARY KEY, firebase_uid varchar(128) NOT NULL UNIQUE,
  email varchar(255) NOT NULL UNIQUE, display_name varchar(120), phone varchar(32),
  role varchar(20) NOT NULL DEFAULT 'user', account_status varchar(20) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_users_firebase_uid ON users(firebase_uid);

CREATE TABLE operators (
  id uuid PRIMARY KEY, slug varchar(64) NOT NULL UNIQUE, name varchar(120) NOT NULL,
  official_website text, android_app_url text, ios_app_url text, support_phone varchar(120),
  support_email varchar(120), payment_information text,
  reservation_support varchar(64) NOT NULL DEFAULT 'unknown', api_or_ocpi_information text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE TABLE charging_stations (
  id uuid PRIMARY KEY, name varchar(200) NOT NULL,
  operator_id uuid REFERENCES operators(id) ON DELETE SET NULL,
  address text NOT NULL, city varchar(100) NOT NULL, district varchar(100) NOT NULL,
  state varchar(80) NOT NULL DEFAULT 'Karnataka',
  latitude double precision NOT NULL, longitude double precision NOT NULL,
  location geography(Point,4326) NOT NULL,
  charging_type varchar(32) NOT NULL DEFAULT 'MIXED', opening_hours varchar(160),
  pricing_info text, pricing_verified boolean NOT NULL DEFAULT false,
  amenities_summary jsonb NOT NULL DEFAULT '[]'::jsonb, official_station_url text,
  phone varchar(64), source varchar(120) NOT NULL, source_id varchar(160) NOT NULL,
  verification_status varchar(32) NOT NULL DEFAULT 'listed',
  confidence_score numeric(4,3) NOT NULL DEFAULT 0.500,
  last_verified_at timestamptz, data_updated_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_charging_stations_operator_id ON charging_stations(operator_id);
CREATE INDEX ix_charging_stations_city ON charging_stations(city);
CREATE INDEX ix_charging_stations_district ON charging_stations(district);
CREATE INDEX ix_charging_stations_state ON charging_stations(state);
CREATE INDEX ix_charging_stations_verification ON charging_stations(verification_status);
CREATE INDEX ix_stations_active_state_conf ON charging_stations(is_active,state,confidence_score DESC);
CREATE INDEX ix_stations_active_lat_lon ON charging_stations(is_active,latitude,longitude);
CREATE INDEX ix_stations_location_gist ON charging_stations USING GIST(location);
CREATE INDEX ix_stations_name_trgm ON charging_stations USING GIN(name gin_trgm_ops);

CREATE TABLE charging_connectors (
  id uuid PRIMARY KEY, station_id uuid NOT NULL REFERENCES charging_stations(id) ON DELETE CASCADE,
  connector_type varchar(40) NOT NULL, current_type varchar(8) NOT NULL DEFAULT 'DC',
  power_kw numeric(6,2), connector_count integer NOT NULL DEFAULT 1,
  operational_status varchar(32) NOT NULL DEFAULT 'unknown',
  availability_status varchar(32) NOT NULL DEFAULT 'unknown',
  availability_updated_at timestamptz, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_charging_connectors_station_id ON charging_connectors(station_id);
CREATE INDEX ix_charging_connectors_type ON charging_connectors(connector_type);
CREATE INDEX ix_connectors_station_type_power ON charging_connectors(station_id,connector_type,power_kw);

CREATE TABLE station_source_records (
  id uuid PRIMARY KEY, station_id uuid REFERENCES charging_stations(id) ON DELETE SET NULL,
  source_name varchar(120) NOT NULL, source_record_id varchar(160) NOT NULL,
  raw_name text, raw_operator text, raw_address text, raw_latitude double precision,
  raw_longitude double precision, raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_status varchar(32) NOT NULL DEFAULT 'matched', match_score numeric(4,3),
  match_breakdown jsonb, ingested_at timestamptz NOT NULL,
  CONSTRAINT uq_source_name_record_id UNIQUE(source_name,source_record_id)
);
CREATE INDEX ix_station_source_records_station_id ON station_source_records(station_id);
CREATE INDEX ix_source_records_status_time ON station_source_records(dedupe_status,ingested_at DESC);

CREATE TABLE station_verification_logs (
  id uuid PRIMARY KEY, station_id uuid NOT NULL REFERENCES charging_stations(id) ON DELETE CASCADE,
  previous_status varchar(32), new_status varchar(32) NOT NULL, notes text,
  verified_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL, verified_at timestamptz NOT NULL
);
CREATE TABLE ev_vehicle_catalog (
  id uuid PRIMARY KEY, manufacturer varchar(80) NOT NULL, model varchar(80) NOT NULL,
  variant varchar(120) NOT NULL, model_year integer NOT NULL,
  battery_capacity_kwh numeric(6,2) NOT NULL, usable_battery_kwh numeric(6,2) NOT NULL,
  consumption_kwh_per_100km numeric(6,2) NOT NULL,
  connector_types jsonb NOT NULL DEFAULT '[]'::jsonb, max_ac_power_kw numeric(6,2) NOT NULL,
  max_dc_power_kw numeric(6,2) NOT NULL, charging_curve_json jsonb,
  specs_source varchar(48) NOT NULL DEFAULT 'oem_verified', specs_notes varchar(240)
);
CREATE TABLE vehicles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nickname varchar(100) NOT NULL, manufacturer varchar(80) NOT NULL, model varchar(80) NOT NULL,
  variant varchar(120) NOT NULL, model_year integer NOT NULL,
  battery_capacity_kwh numeric(6,2) NOT NULL CHECK (battery_capacity_kwh > 0),
  usable_battery_kwh numeric(6,2) NOT NULL CHECK (usable_battery_kwh > 0 AND usable_battery_kwh <= battery_capacity_kwh),
  consumption_kwh_per_100km numeric(6,2) NOT NULL CHECK (consumption_kwh_per_100km > 0),
  connector_types jsonb NOT NULL DEFAULT '[]'::jsonb,
  max_ac_power_kw numeric(6,2) NOT NULL CHECK (max_ac_power_kw >= 0),
  max_dc_power_kw numeric(6,2) NOT NULL CHECK (max_dc_power_kw >= 0),
  charging_curve_json jsonb, specs_source varchar(48) NOT NULL DEFAULT 'user_entered',
  is_default boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_vehicles_user_id ON vehicles(user_id);
CREATE INDEX ix_vehicles_user_default_created ON vehicles(user_id,is_default DESC,created_at DESC);

CREATE TABLE amenities (
  id uuid PRIMARY KEY, name varchar(200) NOT NULL, category varchar(48) NOT NULL,
  address text, city varchar(100), latitude double precision NOT NULL,
  longitude double precision NOT NULL, location geography(Point,4326) NOT NULL,
  opening_hours varchar(160), rating numeric(3,2),
  family_friendly_tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  source varchar(120) NOT NULL DEFAULT 'OpenStreetMap', source_id varchar(160),
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_amenities_category ON amenities(category);
CREATE INDEX ix_amenities_city ON amenities(city);
CREATE INDEX ix_amenities_location_gist ON amenities USING GIST(location);
CREATE INDEX ix_amenities_lat_lon ON amenities(latitude,longitude);

CREATE TABLE trips (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vehicle_id uuid REFERENCES vehicles(id) ON DELETE SET NULL, title varchar(200) NOT NULL,
  origin_name varchar(160) NOT NULL, origin_lat double precision NOT NULL, origin_lon double precision NOT NULL,
  destination_name varchar(160) NOT NULL, destination_lat double precision NOT NULL, destination_lon double precision NOT NULL,
  start_soc_pct numeric(5,2) NOT NULL, target_arrival_soc_pct numeric(5,2) NOT NULL,
  max_stops integer, preferences_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  total_distance_km numeric(8,2) NOT NULL, estimated_drive_minutes integer NOT NULL,
  estimated_charge_minutes integer NOT NULL, total_energy_kwh numeric(8,2) NOT NULL,
  arrival_soc_pct numeric(5,2) NOT NULL, routing_source varchar(48) NOT NULL DEFAULT 'osrm_live',
  route_geojson jsonb NOT NULL DEFAULT '{}'::jsonb, explanation_summary text NOT NULL,
  assumptions_json jsonb NOT NULL DEFAULT '[]'::jsonb, is_saved boolean NOT NULL DEFAULT false,
  status varchar(32) NOT NULL DEFAULT 'planned', created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX ix_trips_user_id ON trips(user_id);
CREATE INDEX ix_trips_is_saved ON trips(is_saved);
CREATE INDEX ix_trips_user_created ON trips(user_id,created_at DESC);

CREATE TABLE trip_stops (
  id uuid PRIMARY KEY, trip_id uuid NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_order integer NOT NULL, station_id uuid REFERENCES charging_stations(id) ON DELETE SET NULL,
  connector_id uuid REFERENCES charging_connectors(id) ON DELETE SET NULL,
  station_name_snapshot varchar(200) NOT NULL, distance_from_origin_km numeric(8,2) NOT NULL,
  detour_km numeric(6,2) NOT NULL DEFAULT 0, arrival_soc_pct numeric(5,2) NOT NULL,
  departure_soc_pct numeric(5,2) NOT NULL, energy_added_kwh numeric(7,2) NOT NULL,
  estimated_charge_minutes integer NOT NULL, estimated_power_kw numeric(6,2) NOT NULL,
  selection_reason text NOT NULL, alternatives_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_backup boolean NOT NULL DEFAULT false
);
CREATE INDEX ix_trip_stops_trip_id ON trip_stops(trip_id);
CREATE INDEX ix_trip_stops_trip_order ON trip_stops(trip_id,stop_order);

CREATE TABLE sync_outbox (
  id uuid PRIMARY KEY, aggregate_type varchar(48) NOT NULL, aggregate_id varchar(128) NOT NULL,
  target_system varchar(32) NOT NULL DEFAULT 'firestore', idempotency_key varchar(160) NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb, status varchar(24) NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0, last_error text, created_at timestamptz NOT NULL, dispatched_at timestamptz
);
CREATE INDEX ix_sync_outbox_status ON sync_outbox(status);
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY, actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(80) NOT NULL, entity_type varchar(64) NOT NULL, entity_id varchar(128) NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL
);
CREATE INDEX ix_audit_logs_actor_user_id ON audit_logs(actor_user_id);
CREATE INDEX ix_audit_logs_action ON audit_logs(action);
CREATE INDEX ix_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE TABLE user_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences_json jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL, message text NOT NULL, type varchar(32) NOT NULL DEFAULT 'info',
  read boolean NOT NULL DEFAULT false, related_entity_id uuid, deep_link text,
  idempotency_key varchar(160) UNIQUE, created_at timestamptz NOT NULL
);
CREATE INDEX ix_notifications_user_created ON notifications(user_id,created_at DESC);
CREATE TABLE activity (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type varchar(64) NOT NULL, title text NOT NULL, description text NOT NULL,
  related_entity_id uuid, metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(160) UNIQUE, created_at timestamptz NOT NULL
);
CREATE INDEX ix_activity_user_created ON activity(user_id,created_at DESC);

-- App access is server-only. Do not expose application tables to Data API roles.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','operators','charging_stations','charging_connectors',
    'station_source_records','station_verification_logs','ev_vehicle_catalog','vehicles',
    'amenities','trips','trip_stops','sync_outbox','audit_logs','user_preferences',
    'notifications','activity']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.spatial_ref_sys FROM PUBLIC, anon, authenticated;
