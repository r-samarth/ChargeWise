-- Keep PostGIS geography columns in sync for both FastAPI and Worker writes.
-- The D1-era Worker INSERT statements intentionally send latitude/longitude
-- only; these triggers make the PostGIS representation authoritative and
-- prevent NOT NULL violations when the Worker moves to PostgreSQL.
CREATE OR REPLACE FUNCTION public.chargewise_set_station_geography()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.location := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chargewise_station_geography ON public.charging_stations;
CREATE TRIGGER trg_chargewise_station_geography
BEFORE INSERT OR UPDATE OF latitude, longitude
ON public.charging_stations
FOR EACH ROW
EXECUTE FUNCTION public.chargewise_set_station_geography();

CREATE OR REPLACE FUNCTION public.chargewise_set_amenity_geography()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.location := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chargewise_amenity_geography ON public.amenities;
CREATE TRIGGER trg_chargewise_amenity_geography
BEFORE INSERT OR UPDATE OF latitude, longitude
ON public.amenities
FOR EACH ROW
EXECUTE FUNCTION public.chargewise_set_amenity_geography();
