-- Server-side runtime role model. Roles are created NOLOGIN so credentials
-- can be provisioned independently in Cloudflare Hyperdrive and Render.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chargewise_runtime') THEN
    CREATE ROLE chargewise_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chargewise_worker') THEN
    CREATE ROLE chargewise_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chargewise_render') THEN
    CREATE ROLE chargewise_render NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;

GRANT chargewise_runtime TO chargewise_worker;
GRANT chargewise_runtime TO chargewise_render;
GRANT CONNECT ON DATABASE postgres TO chargewise_runtime;
GRANT USAGE ON SCHEMA public TO chargewise_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.activity, public.amenities, public.audit_logs,
  public.charging_connectors, public.charging_stations, public.ev_vehicle_catalog,
  public.notifications, public.operators, public.station_source_records,
  public.station_verification_logs, public.sync_outbox, public.trip_stops,
  public.trips, public.user_preferences, public.users, public.vehicles
TO chargewise_runtime;
GRANT SELECT ON public.spatial_ref_sys TO chargewise_runtime;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'activity','amenities','audit_logs','charging_connectors','charging_stations',
    'ev_vehicle_catalog','notifications','operators','station_source_records',
    'station_verification_logs','sync_outbox','trip_stops','trips',
    'user_preferences','users','vehicles'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS chargewise_runtime_access ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chargewise_runtime_access ON public.%I FOR ALL TO chargewise_runtime USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END $$;
