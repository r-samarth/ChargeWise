// Trip planner ported from backend/app/services/trip_service.py +
// algorithms/planner.py, with free-tier guards: route polyline downsampled
// to <=250 vertices before station projection, bulk-loaded station set.
import {
  bestConnector, chargingMinutes, haversineKm, legEnergyKwh, navUrl, round,
  VERIFICATION_PENALTY, type ConnectorLike, type VehicleLike,
} from "./lib";

export interface StationRow {
  id: string; name: string; city: string; district: string; state: string;
  latitude: number; longitude: number; verification_status: string;
  operator: unknown; connectors: ConnectorLike[];
}
export interface AmenityRow {
  id: string; name: string; category: string; latitude: number; longitude: number;
  [key: string]: unknown;
}
export interface PlanInput {
  originName: string; originLat: number; originLon: number;
  destinationName: string; destinationLat: number; destinationLon: number;
  startSoc: number; targetSoc: number; reserveSoc: number;
  maxStops: number | null; maxDetourKm: number; preferFastDc: boolean;
  preferredAmenities: string[]; includeUnverified: boolean;
}
export interface PlannedStop {
  station: StationRow; connector: ConnectorLike; effectiveKw: number;
  alongKm: number; detourKm: number; arrivalSoc: number; departureSoc: number;
  energyAddedKwh: number; chargeMinutes: number; reason: string;
  nearbyAmenities: AmenityRow[]; alternatives: Array<Record<string, unknown>>;
}
export interface PlanResult {
  feasible: boolean; failureReason: string | null;
  totalDistanceKm: number; driveMinutes: number; chargeMinutes: number;
  totalEnergyKwh: number; arrivalSoc: number; routingSource: string;
  elevationAdjusted: boolean; routeGeojson: Record<string, unknown>;
  explanation: string; assumptions: string[]; limitations: string[];
  stops: PlannedStop[];
  socProfile: Array<{ label: string; distance_km: number; soc_pct: number; elevation_m?: number }>;
}

interface Route { distanceKm: number; durationMinutes: number; coords: Array<[number, number]>; geojson: Record<string, unknown>; source: string }

async function fetchRoute(waypoints: Array<[number, number]>, osrmBase: string): Promise<Route> {
  const coordsStr = waypoints.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(";");
  try {
    const res = await fetch(
      `${osrmBase.replace(/\/$/, "")}/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&steps=false`,
      { signal: AbortSignal.timeout(10000) },
    );
    if (res.ok) {
      const data = (await res.json()) as any;
      const route = data?.routes?.[0];
      if (data?.code === "Ok" && route) {
        return {
          distanceKm: round(route.distance / 1000, 2),
          durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          coords: route.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as [number, number]),
          geojson: { type: "Feature", geometry: route.geometry, properties: { routing_source: "osrm_live" } },
          source: "osrm_live",
        };
      }
    }
  } catch { /* fall through to corridor fallback */ }
  let straight = 0;
  const dense: Array<[number, number]> = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [lat1, lon1] = waypoints[i];
    const [lat2, lon2] = waypoints[i + 1];
    straight += haversineKm(lat1, lon1, lat2, lon2);
    const steps = Math.max(4, Math.floor(haversineKm(lat1, lon1, lat2, lon2) / 5));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      dense.push([lat1 + t * (lat2 - lat1), lon1 + t * (lon2 - lon1)]);
    }
  }
  dense.push(waypoints[waypoints.length - 1]);
  const roadKm = round(straight * 1.28, 2);
  return {
    distanceKm: roadKm,
    durationMinutes: Math.max(5, Math.round((roadKm / 52) * 60)),
    coords: dense,
    geojson: {
      type: "Feature",
      geometry: { type: "LineString", coordinates: dense.map(([lat, lon]) => [round(lon, 6), round(lat, 6)]) },
      properties: { routing_source: "corridor_fallback" },
    },
    source: "corridor_fallback",
  };
}

async function fetchElevations(coords: Array<[number, number]>, url: string): Promise<number[]> {
  const sampleCount = 24;
  let sampled = coords;
  if (coords.length > sampleCount) {
    const step = (coords.length - 1) / (sampleCount - 1);
    sampled = Array.from({ length: sampleCount }, (_, i) => coords[Math.round(i * step)]);
  }
  try {
    const lats = sampled.map((p) => p[0].toFixed(5)).join(",");
    const lons = sampled.map((p) => p[1].toFixed(5)).join(",");
    const res = await fetch(`${url}?latitude=${lats}&longitude=${lons}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = (await res.json()) as any;
      if (Array.isArray(data?.elevation) && data.elevation.length === sampled.length)
        return data.elevation.map(Number);
    }
  } catch { /* flat model */ }
  return [];
}

function elevationDeltas(elevations: number[], startRatio: number, endRatio: number): [number, number] {
  if (elevations.length < 2) return [0, 0];
  const n = elevations.length - 1;
  const i0 = Math.max(0, Math.min(n, Math.round(startRatio * n)));
  const i1 = Math.max(i0, Math.min(n, Math.round(endRatio * n)));
  let gain = 0, loss = 0;
  for (let i = i0; i < i1; i++) {
    const diff = elevations[i + 1] - elevations[i];
    if (diff > 0) gain += diff; else loss += -diff;
  }
  return [round(gain, 1), round(loss, 1)];
}

function downsample(coords: Array<[number, number]>, max = 250): Array<[number, number]> {
  if (coords.length <= max) return coords;
  const step = (coords.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => coords[Math.round(i * step)]);
}

interface Candidate {
  station: StationRow; connector: ConnectorLike; effectiveKw: number;
  alongKm: number; offRouteKm: number; detourKm: number;
  amenityScore: number; nearbyAmenities: AmenityRow[];
}

export async function planTrip(
  input: PlanInput,
  vehicle: VehicleLike,
  stations: StationRow[],
  amenities: AmenityRow[],
  env: { osrmBase: string; elevationUrl: string },
): Promise<PlanResult> {
  const route = await fetchRoute(
    [[input.originLat, input.originLon], [input.destinationLat, input.destinationLon]],
    env.osrmBase,
  );
  const elevations = await fetchElevations(route.coords, env.elevationUrl);
  const elevationAdjusted = elevations.length > 0;
  const totalKm = route.distanceKm;
  const mass = vehicle.usable_battery_kwh < 10 ? 165 : 1900;
  const socForEnergy = (kwh: number) => (kwh / vehicle.usable_battery_kwh) * 100;
  const legSoc = (fromKm: number, toKm: number, extraKm = 0): number => {
    const [gain, loss] = elevationDeltas(
      elevations,
      totalKm > 0 ? fromKm / totalKm : 0,
      totalKm > 0 ? toKm / totalKm : 0,
    );
    return socForEnergy(legEnergyKwh({
      distanceKm: Math.max(0, toKm - fromKm) + extraKm,
      consumptionKwhPer100km: vehicle.consumption_kwh_per_100km,
      elevationGainM: gain, elevationLossM: loss, vehicleMassKg: mass,
    }));
  };

  const assumptions = [
    `Consumption ${vehicle.consumption_kwh_per_100km} kWh/100 km, usable battery ${vehicle.usable_battery_kwh} kWh.`,
    elevationAdjusted
      ? "Elevation profile from Open-Meteo applied to leg energy (climb/regen model)."
      : "Flat elevation model (elevation service unavailable).",
    route.source === "osrm_live"
      ? "Road route and distance from OSRM."
      : "OSRM unavailable: corridor fallback distance (straight-line x1.28 at 52 km/h).",
    "Charging time uses a multi-stage CCCV taper with 92% efficiency and 4 min plug-in overhead.",
  ];
  const limitations = [
    "Live charger occupancy is not confirmed; check the operator app before relying on a stop.",
    "Pricing is shown only where verified; otherwise confirm in the operator app.",
  ];

  // Candidate stations projected onto the route.
  const polyline = downsample(route.coords);
  const cumKm: number[] = [0];
  for (let i = 1; i < polyline.length; i++)
    cumKm.push(cumKm[i - 1] + haversineKm(...polyline[i - 1], ...polyline[i]));
  const polylineKm = cumKm[cumKm.length - 1] || totalKm;
  const scale = polylineKm > 0 ? totalKm / polylineKm : 1;

  const candidates: Candidate[] = [];
  for (const station of stations) {
    if (station.verification_status === "temporarily_unavailable") continue;
    if (!input.includeUnverified &&
        (station.verification_status === "listed" || station.verification_status === "unknown_or_stale"))
      continue;
    const best = bestConnector(station.connectors, vehicle, input.preferFastDc);
    if (!best) continue;
    let bestDist = Infinity, bestAlong = 0;
    for (let i = 0; i < polyline.length; i++) {
      const d = haversineKm(station.latitude, station.longitude, polyline[i][0], polyline[i][1]);
      if (d < bestDist) { bestDist = d; bestAlong = cumKm[i] * scale; }
    }
    if (bestDist > input.maxDetourKm) continue;
    const alongKm = Math.max(1, Math.min(totalKm - 1, bestAlong));
    const nearby = amenities
      .map((a) => ({ a, d: haversineKm(station.latitude, station.longitude, a.latitude, a.longitude) }))
      .filter((x) => x.d <= 3.5)
      .sort((x, y) => x.d - y.d)
      .slice(0, 8)
      .map((x) => x.a);
    const preferredHits = new Set(
      nearby.map((a) => a.category).filter((c) => input.preferredAmenities.includes(c)),
    ).size;
    candidates.push({
      station, connector: best.connector, effectiveKw: best.effectiveKw,
      alongKm, offRouteKm: round(bestDist, 3), detourKm: round(bestDist * 2 * 1.15, 2),
      amenityScore: 4 * preferredHits + Math.min(3, 0.5 * nearby.length),
      nearbyAmenities: nearby,
    });
  }
  candidates.sort((a, b) => a.alongKm - b.alongKm);

  const targetArrival = Math.max(input.reserveSoc, input.targetSoc);
  const directArrivalSoc = input.startSoc - legSoc(0, totalKm);

  const finish = (
    stops: PlannedStop[], arrivalSoc: number, driveMinutes: number,
    distanceKm: number, geojson: Record<string, unknown>, explanation: string,
  ): PlanResult => {
    const chargeMinutes = stops.reduce((s, x) => s + x.chargeMinutes, 0);
    const totalEnergy = round(
      ((input.startSoc - arrivalSoc) / 100) * vehicle.usable_battery_kwh +
        stops.reduce((s, x) => s + x.energyAddedKwh, 0), 2);
    const socProfile: PlanResult["socProfile"] = [
      { label: input.originName, distance_km: 0, soc_pct: round(input.startSoc, 1) },
    ];
    for (const stop of stops) {
      socProfile.push({
        label: stop.station.name, distance_km: round(stop.alongKm, 1),
        soc_pct: round(stop.arrivalSoc, 1),
      });
      socProfile.push({
        label: `${stop.station.name} (depart)`, distance_km: round(stop.alongKm, 1),
        soc_pct: round(stop.departureSoc, 1),
      });
    }
    socProfile.push({
      label: input.destinationName, distance_km: round(distanceKm, 1),
      soc_pct: round(arrivalSoc, 1),
    });
    return {
      feasible: true, failureReason: null, totalDistanceKm: round(distanceKm, 2),
      driveMinutes, chargeMinutes, totalEnergyKwh: totalEnergy,
      arrivalSoc: round(arrivalSoc, 2), routingSource: route.source,
      elevationAdjusted, routeGeojson: geojson, explanation, assumptions, limitations,
      stops, socProfile,
    };
  };

  if (directArrivalSoc >= targetArrival) {
    const backups = [...candidates]
      .sort((a, b) => b.effectiveKw - a.effectiveKw)
      .slice(0, 3)
      .map((c) => c.station.name);
    return finish([], directArrivalSoc, route.durationMinutes, totalKm, route.geojson,
      `Direct drive is feasible: arrive at ${round(directArrivalSoc, 1)}% SOC with no charging stop needed.` +
      (backups.length ? ` Fastest corridor backups if needed: ${backups.join(", ")}.` : ""));
  }

  // Dijkstra over (candidate index, stops used); origin is index -1.
  const maxStops = input.maxStops ?? Math.min(6, candidates.length);
  interface Node {
    idx: number; stopsUsed: number; cost: number; socAtDeparture: number;
    path: Array<{ cand: Candidate; arrivalSoc: number; departureSoc: number; chargeMinutes: number; energyAdded: number }>;
  }
  const start: Node = { idx: -1, stopsUsed: 0, cost: 0, socAtDeparture: input.startSoc, path: [] };
  const queue: Node[] = [start];
  const bestSeen = new Map<string, number>();
  let goal: { node: Node; arrivalSoc: number } | null = null;

  const chargeTo = (cand: Candidate, arrivalSoc: number, neededDeparture: number) => {
    // Charge to 80% sweet spot, or 92% if needed; hard cap 95%.
    let departure = Math.max(80, neededDeparture);
    if (departure > 80 && neededDeparture <= 92) departure = Math.max(80, neededDeparture);
    departure = Math.min(95, departure);
    if (departure <= arrivalSoc) departure = arrivalSoc;
    const est = chargingMinutes({
      usableKwh: vehicle.usable_battery_kwh, fromSoc: arrivalSoc,
      toSoc: departure, peakKw: cand.effectiveKw, curve: vehicle.charging_curve_json,
    });
    return { departure, minutes: est.minutes, energy: est.energyKwh };
  };

  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const node = queue.shift()!;
    const fromKm = node.idx === -1 ? 0 : candidates[node.idx].alongKm;

    // Try finishing to destination.
    const finalLegSoc = legSoc(fromKm, totalKm, node.idx === -1 ? 0 : candidates[node.idx].detourKm / 2);
    if (node.idx !== -1 || maxStops >= 0) {
      const arrival = node.socAtDeparture - finalLegSoc;
      if (node.path.length > 0 && arrival >= input.reserveSoc) {
        // Final stop charges only the minimum: recompute last stop departure.
        goal = { node, arrivalSoc: arrival };
        break;
      }
    }
    if (node.stopsUsed >= maxStops) continue;

    for (let j = node.idx + 1; j < candidates.length; j++) {
      const cand = candidates[j];
      if (cand.alongKm <= fromKm) continue;
      const extra = (node.idx === -1 ? 0 : candidates[node.idx].detourKm / 2) + cand.detourKm / 2;
      const arrivalSoc = node.socAtDeparture - legSoc(fromKm, cand.alongKm, extra);
      if (arrivalSoc < input.reserveSoc) {
        // Further stations only get harder from this node if SOC is the blocker
        // and along-route distance grows; keep scanning in case of elevation.
        continue;
      }
      // Departure needed to reach the next candidate or destination.
      const nextKm = j + 1 < candidates.length ? candidates[j + 1].alongKm : totalKm;
      const needed = input.reserveSoc + legSoc(cand.alongKm, Math.min(nextKm, totalKm), cand.detourKm / 2);
      if (needed > 95 && nextKm >= totalKm) continue;
      const { departure, minutes, energy } = chargeTo(cand, arrivalSoc, needed);
      const penalty = VERIFICATION_PENALTY[cand.station.verification_status] ?? 15;
      const edgeCost = minutes + (cand.detourKm / 45) * 60 + 6 + penalty - cand.amenityScore;
      const key = `${j}:${node.stopsUsed + 1}`;
      const newCost = node.cost + edgeCost;
      if (bestSeen.has(key) && bestSeen.get(key)! <= newCost) continue;
      bestSeen.set(key, newCost);
      queue.push({
        idx: j, stopsUsed: node.stopsUsed + 1, cost: newCost, socAtDeparture: departure,
        path: [...node.path, { cand, arrivalSoc, departureSoc: departure, chargeMinutes: minutes, energyAdded: energy }],
      });
    }
  }

  if (!goal) {
    return {
      feasible: false,
      failureReason:
        "No feasible charging plan found within the reserve SOC, detour and stop limits. " +
        "Try a higher start SOC, larger max detour, more stops, or include unverified stations.",
      totalDistanceKm: round(totalKm, 2), driveMinutes: route.durationMinutes,
      chargeMinutes: 0, totalEnergyKwh: 0, arrivalSoc: round(directArrivalSoc, 2),
      routingSource: route.source, elevationAdjusted, routeGeojson: route.geojson,
      explanation: "Trip is not feasible with the current constraints and verified station coverage.",
      assumptions, limitations, stops: [],
      socProfile: [
        { label: input.originName, distance_km: 0, soc_pct: round(input.startSoc, 1) },
        { label: input.destinationName, distance_km: round(totalKm, 1), soc_pct: round(directArrivalSoc, 1) },
      ],
    };
  }

  // Trim final stop charge to the minimum needed for target arrival.
  const path = goal.node.path.map((p) => ({ ...p }));
  const last = path[path.length - 1];
  const finalLeg = legSoc(last.cand.alongKm, totalKm, last.cand.detourKm / 2);
  const minDeparture = Math.min(95, Math.max(last.arrivalSoc, targetArrival + finalLeg));
  if (minDeparture < last.departureSoc) {
    const est = chargingMinutes({
      usableKwh: vehicle.usable_battery_kwh, fromSoc: last.arrivalSoc,
      toSoc: minDeparture, peakKw: last.cand.effectiveKw, curve: vehicle.charging_curve_json,
    });
    last.departureSoc = minDeparture;
    last.chargeMinutes = est.minutes;
    last.energyAdded = est.energyKwh;
  }
  const arrivalSoc = last.departureSoc - finalLeg;

  const stops: PlannedStop[] = path.map((p) => {
    const alternatives = candidates
      .filter((c) => c.station.id !== p.cand.station.id && Math.abs(c.alongKm - p.cand.alongKm) <= 35)
      .sort((a, b) => b.effectiveKw - a.effectiveKw)
      .slice(0, 3)
      .map((c) => ({
        station_id: c.station.id, name: c.station.name, city: c.station.city,
        distance_from_origin_km: round(c.alongKm, 2),
        connector_type: c.connector.connector_type,
        power_kw: c.connector.power_kw,
        verification_status: c.station.verification_status,
      }));
    return {
      station: p.cand.station, connector: p.cand.connector, effectiveKw: p.cand.effectiveKw,
      alongKm: p.cand.alongKm, detourKm: p.cand.detourKm,
      arrivalSoc: p.arrivalSoc, departureSoc: p.departureSoc,
      energyAddedKwh: p.energyAdded, chargeMinutes: p.chargeMinutes,
      reason:
        `${p.cand.connector.connector_type} at up to ${round(p.cand.effectiveKw, 1)} kW effective, ` +
        `${round(p.cand.detourKm, 1)} km detour, ${p.cand.station.verification_status.replace(/_/g, " ")}.` +
        (p.cand.nearbyAmenities.length
          ? ` Nearby: ${[...new Set(p.cand.nearbyAmenities.map((a) => a.category))].join(", ")}.`
          : ""),
      nearbyAmenities: p.cand.nearbyAmenities, alternatives,
    };
  });

  // Re-route through stops when OSRM was the source.
  let distanceKm = totalKm + stops.reduce((s, x) => s + x.detourKm, 0);
  let driveMinutes = route.durationMinutes +
    Math.round(stops.reduce((s, x) => s + (x.detourKm / 45) * 60, 0));
  let geojson = route.geojson;
  if (route.source === "osrm_live" && stops.length) {
    const rerouted = await fetchRoute(
      [[input.originLat, input.originLon],
       ...stops.map((s) => [s.station.latitude, s.station.longitude] as [number, number]),
       [input.destinationLat, input.destinationLon]],
      env.osrmBase,
    );
    if (rerouted.source === "osrm_live") {
      distanceKm = rerouted.distanceKm;
      driveMinutes = rerouted.durationMinutes;
      geojson = rerouted.geojson;
    }
  }

  return finish(stops, arrivalSoc, driveMinutes, distanceKm, geojson,
    `Plan with ${stops.length} charging stop${stops.length === 1 ? "" : "s"}: ` +
    stops.map((s) => `${s.station.name} (${round(s.arrivalSoc, 0)}%→${round(s.departureSoc, 0)}%, ${s.chargeMinutes} min)`).join("; ") +
    `. Arrive at ${round(arrivalSoc, 1)}% SOC.`);
}

export { navUrl };
