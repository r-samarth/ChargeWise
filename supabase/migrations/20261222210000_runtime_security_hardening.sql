-- Tighten development runtime roles and PostGIS helper functions.
ALTER ROLE chargewise_worker INHERIT;
ALTER ROLE chargewise_render INHERIT;

ALTER TABLE public.spatial_ref_sys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chargewise_runtime_spatial_ref_sys_read ON public.spatial_ref_sys;
CREATE POLICY chargewise_runtime_spatial_ref_sys_read
  ON public.spatial_ref_sys FOR SELECT TO chargewise_runtime USING (true);
GRANT SELECT ON public.spatial_ref_sys TO chargewise_runtime;

REVOKE EXECUTE ON FUNCTION public.st_estimatedextent(text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.st_estimatedextent(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.st_estimatedextent(text, text, text, boolean) FROM PUBLIC, anon, authenticated;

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
