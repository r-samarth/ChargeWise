
ALTER ROLE chargewise_worker INHERIT;
ALTER ROLE chargewise_render INHERIT;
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
    EXECUTE format('CREATE POLICY chargewise_runtime_access ON public.%I FOR ALL TO chargewise_runtime USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.chargewise_set_station_geography()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.location := public.ST_SetSRID(public.ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::public.geography;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.chargewise_set_amenity_geography()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.location := public.ST_SetSRID(public.ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::public.geography;
  RETURN NEW;
END;
$$;
