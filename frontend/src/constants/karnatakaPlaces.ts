import { SOUTH_INDIA_PLACES } from "./southIndiaPlaces";

export interface KarnatakaPlace {
  name: string;
  district: string;
  lat: number;
  lon: number;
}

// Re-export Karnataka subset derived from unified South India places catalog
export const KARNATAKA_PLACES: KarnatakaPlace[] = SOUTH_INDIA_PLACES.filter(
  (p) => p.state === "Karnataka"
).map(({ name, district, lat, lon }) => ({ name, district, lat, lon }));
