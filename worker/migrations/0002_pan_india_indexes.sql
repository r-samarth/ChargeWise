-- Pan-India scale indexes: state/bbox station browsing and planner corridor
-- loads must stay indexed as the station table grows beyond Karnataka.
-- Safe/idempotent (IF NOT EXISTS); apply with wrangler d1 migrations apply.
CREATE INDEX IF NOT EXISTS idx_stations_active_state_conf
  ON charging_stations(is_active, state, confidence_score DESC);
CREATE INDEX IF NOT EXISTS idx_stations_active_lat_lon
  ON charging_stations(is_active, latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_connectors_station_type_power
  ON charging_connectors(station_id, connector_type, power_kw);
