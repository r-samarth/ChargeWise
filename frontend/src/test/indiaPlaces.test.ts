import { describe, expect, it } from "vitest";
import {
  INDIA_PLACES,
  INDIA_PLACE_STATE_ORDER,
  POPULAR_INDIA_CORRIDORS,
} from "../constants/indiaPlaces";
import { SOUTH_INDIA_PLACES } from "../constants/southIndiaPlaces";

describe("pan-India trip planner places", () => {
  it("keeps every South-India place and the Mysuru -> Mangaluru default", () => {
    const names = new Set(INDIA_PLACES.map((p) => p.name));
    for (const p of SOUTH_INDIA_PLACES) expect(names.has(p.name)).toBe(true);
    expect(names.has("Mysuru")).toBe(true);
    expect(names.has("Mangaluru")).toBe(true);
  });

  it("covers all 36 states/UTs with Karnataka first in dropdown order", () => {
    const states = new Set(INDIA_PLACES.map((p) => p.state));
    expect(states.size).toBe(36);
    expect(INDIA_PLACE_STATE_ORDER[0]).toBe("Karnataka");
    expect(new Set(INDIA_PLACE_STATE_ORDER)).toEqual(states);
    for (const city of [
      "Delhi", "Mumbai", "Pune", "Ahmedabad", "Jaipur", "Lucknow",
      "Kolkata", "Bhubaneswar", "Guwahati", "Patna", "Ranchi", "Raipur",
      "Bhopal", "Indore", "Nagpur", "Chandigarh", "Dehradun", "Shimla",
      "Srinagar", "Jammu", "Amritsar", "Ludhiana", "Surat", "Vadodara",
      "Rajkot", "Udaipur", "Jodhpur", "Agra", "Kanpur", "Varanasi",
      "Prayagraj",
    ]) {
      expect(INDIA_PLACES.some((p) => p.name === city), city).toBe(true);
    }
  });

  it("has unique names (dropdown value / lookup key) and in-India coordinates", () => {
    const names = INDIA_PLACES.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    for (const p of INDIA_PLACES) {
      expect(p.lat, p.name).toBeGreaterThan(6);
      expect(p.lat, p.name).toBeLessThan(38);
      expect(p.lon, p.name).toBeGreaterThan(68);
      expect(p.lon, p.name).toBeLessThan(98);
    }
  });

  it("every popular corridor resolves to known places", () => {
    const names = new Set(INDIA_PLACES.map((p) => p.name));
    expect(POPULAR_INDIA_CORRIDORS[0].origin).toBe("Mysuru");
    expect(POPULAR_INDIA_CORRIDORS[0].destination).toBe("Mangaluru");
    for (const c of POPULAR_INDIA_CORRIDORS) {
      expect(names.has(c.origin), c.id).toBe(true);
      expect(names.has(c.destination), c.id).toBe(true);
    }
  });
});
