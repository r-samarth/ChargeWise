// Trip planner ported from backend/app/services/trip_service.py +
// algorithms/planner.py, with free-tier guards: route polyline downsampled
// to <=250 vertices before station projection, bulk-loaded station set.
import {
  bestConnector, canPlanWithStation, chargingMinutes, haversineKm, isOpen24Hours, isVerifiedStatus,
  legEnergyKwh, navUrl, plannedDepartureSoc, round, STOP_PENALTY_MIN,
  tinyTopUpPenaltyMin, verificationPercent, VERIFICATION_PENALTY,
  type ConnectorLike, type VehicleLike,
} from "./lib.ts";

export interface StationRow {
  id: string; name: string; city: string; district: string; state: string;
  latitude: number; longitude: number; address?: string | null; google_place_id?: string | null;
  verification_status: string; confidence_score?: number | null; opening_hours?: string | null;
  audit_verdict?: string | null; planner_eligible?: boolean | number | null;
  navigation_eligible?: boolean | number | null;
  access_level?: string | null; is_active?: boolean | number | null;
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
    "Stops add at least ~28% SOC where possible (fewer, longer charges beat tiny top-ups); only a final leg that needs less is exempt.",
  ];
  const limitations = [
    "Live charger occupancy is not confirmed; check the operator app before relying on a stop.",
    "Pricing is shown only where verified; otherwise confirm in the operator app.",
  ];

  // Candidate stations projected onto the route. Lean by design (free Worker
  // CPU): <=140 polyline vertices, equirectangular approx in the inner loop,
  // route-bbox prefilter, amenity grid lookup, and candidate thinning so the
  // search below is bounded no matter how large the pan-India dataset grows.
  const polyline = downsample(route.coords, 140);
  const cumKm: number[] = [0];
  for (let i = 1; i < polyline.length; i++)
    cumKm.push(cumKm[i - 1] + haversineKm(...polyline[i - 1], ...polyline[i]));
  const polylineKm = cumKm[cumKm.length - 1] || totalKm;
  const scale = polylineKm > 0 ? totalKm / polylineKm : 1;
  const cosLat = Math.max(0.2, Math.cos(((input.originLat + input.destinationLat) / 2) * Math.PI / 180));
  let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
  for (const [la, lo] of polyline) {
    if (la < latMin) latMin = la; if (la > latMax) latMax = la;
    if (lo < lonMin) lonMin = lo; if (lo > lonMax) lonMax = lo;
  }
  const padLat = input.maxDetourKm / 100, padLon = input.maxDetourKm / (100 * cosLat);

  // Amenities in ~4km grid cells; only the 3x3 neighbourhood is scanned.
  const amenityGrid = new Map<string, AmenityRow[]>();
  for (const a of amenities) {
    const key = `${Math.floor(a.latitude / 0.04)},${Math.floor(a.longitude / 0.04)}`;
    const cell = amenityGrid.get(key) ?? [];
    cell.push(a); amenityGrid.set(key, cell);
  }
  const nearbyFor = (lat: number, lon: number): AmenityRow[] => {
    const ci = Math.floor(lat / 0.04), cj = Math.floor(lon / 0.04);
    const hits: Array<{ a: AmenityRow; d: number }> = [];
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++)
        for (const a of amenityGrid.get(`${i},${j}`) ?? []) {
          const d = haversineKm(lat, lon, a.latitude, a.longitude);
          if (d <= 3.5) hits.push({ a, d });
        }
    return hits.sort((x, y) => x.d - y.d).slice(0, 8).map((x) => x.a);
  };

  let candidates: Candidate[] = [];
  for (const station of stations) {
    if (station.verification_status === "temporarily_unavailable") continue;
    if (!canPlanWithStation(station)) continue;
    if (!input.includeUnverified && station.audit_verdict == null &&
        (station.verification_status === "listed" || station.verification_status === "unknown_or_stale"))
      continue;
    if (station.latitude < latMin - padLat || station.latitude > latMax + padLat ||
        station.longitude < lonMin - padLon || station.longitude > lonMax + padLon) continue;
    const connectorCandidates = station.audit_verdict
      ? station.connectors.filter((connector) => connector.power_semantics === "per_connector")
      : station.connectors;
    const best = bestConnector(connectorCandidates, vehicle, input.preferFastDc);
    if (!best) continue;
    // Point-to-segment projection in local km coords (vertex-only projection
    // overstates detours by up to half the vertex spacing on long routes).
    let bestDist = Infinity, bestAlong = 0;
    for (let i = 0; i < polyline.length - 1; i++) {
      const ax = (polyline[i][1] - station.longitude) * 111.32 * cosLat;
      const ay = (polyline[i][0] - station.latitude) * 110.57;
      const bx = (polyline[i + 1][1] - station.longitude) * 111.32 * cosLat;
      const by = (polyline[i + 1][0] - station.latitude) * 110.57;
      const vx = bx - ax, vy = by - ay;
      const len2 = vx * vx + vy * vy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2)) : 0;
      const px = ax + t * vx, py = ay + t * vy;
      const d = Math.sqrt(px * px + py * py);
      if (d < bestDist) {
        bestDist = d;
        bestAlong = (cumKm[i] + t * (cumKm[i + 1] - cumKm[i])) * scale;
      }
    }
    if (bestDist > input.maxDetourKm) continue;
    const alongKm = Math.max(1, Math.min(totalKm - 1, bestAlong));
    const nearby = nearbyFor(station.latitude, station.longitude);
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
  // Thin dense clusters: keep the best 2 per bucket (power, detour,
  // verification), widening buckets until the search set is bounded.
  for (let bucketKm = 12; candidates.length > 180 && bucketKm <= 96; bucketKm *= 2) {
    const buckets = new Map<number, Candidate[]>();
    for (const c of candidates) {
      const k = Math.floor(c.alongKm / bucketKm);
      const list = buckets.get(k) ?? [];
      list.push(c); buckets.set(k, list);
    }
    const score = (c: Candidate) =>
      c.effectiveKw - c.detourKm * 4 - (VERIFICATION_PENALTY[c.station.verification_status] ?? 15);
    candidates = [...buckets.values()]
      .flatMap((list) => list.sort((a, b) => score(b) - score(a)).slice(0, 2))
      .sort((a, b) => a.alongKm - b.alongKm);
  }

  // Arrive with a sane buffer: never plan below 15% even if asked for less;
  // a higher user target is respected as-is.
  const targetArrival = Math.max(15, input.reserveSoc, input.targetSoc);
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
  // Cost is minutes-equivalent: charge time + detour time + a real stop
  // penalty + verification/confidence penalty + tiny-top-up penalty, so the
  // optimum prefers fewer, longer, verified, on-route charges.
  const maxStops = input.maxStops ??
    Math.min(16, candidates.length, Math.ceil(totalKm / 170) + 2);
  interface PathStep {
    cand: Candidate; arrivalSoc: number; departureSoc: number;
    chargeMinutes: number; energyAdded: number;
  }
  interface Node {
    idx: number; stopsUsed: number; cost: number; socAtDeparture: number;
    path: PathStep[];
  }
  // Binary heap by cost (queue.sort() per pop was O(n^2 log n)).
  const heap: Node[] = [{ idx: -1, stopsUsed: 0, cost: 0, socAtDeparture: input.startSoc, path: [] }];
  const heapPush = (n: Node) => {
    heap.push(n);
    for (let i = heap.length - 1; i > 0;) {
      const parent = (i - 1) >> 1;
      if (heap[parent].cost <= heap[i].cost) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]]; i = parent;
    }
  };
  const heapPop = (): Node => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].cost < heap[m].cost) m = l;
        if (r < heap.length && heap[r].cost < heap[m].cost) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const bestSeen = new Map<string, number>();
  interface Goal { node: Node; arrivalSoc: number; cost: number;
    lastDeparture: number; lastMinutes: number; lastEnergy: number }
  let goal: Goal | null = null;
  let expansions = 0;

  const chargeTo = (cand: Candidate, arrivalSoc: number, neededDeparture: number) => {
    const departure = plannedDepartureSoc(arrivalSoc, neededDeparture);
    const est = chargingMinutes({
      usableKwh: vehicle.usable_battery_kwh, fromSoc: arrivalSoc,
      toSoc: departure, peakKw: cand.effectiveKw, curve: vehicle.charging_curve_json,
    });
    return { departure, minutes: est.minutes, energy: est.energyKwh };
  };

  while (heap.length && expansions < 6000) {
    // Trimming the final charge can undercut a node's cost by up to ~60min,
    // so only stop once the cheapest queued node cannot beat the goal even
    // after a maximal trim.
    if (goal && heap[0].cost - 60 >= goal.cost) break;
    const node = heapPop();
    expansions++;
    const fromKm = node.idx === -1 ? 0 : candidates[node.idx].alongKm;

    // Try finishing: final stop may charge only what the last leg needs
    // (exempt from the minimum increment), but a tiny final top-up still
    // carries half penalty so a plan that charges more earlier / skips the
    // stop wins when one exists.
    if (node.path.length > 0) {
      const lastStep = node.path[node.path.length - 1];
      const finalLeg = legSoc(fromKm, totalKm, candidates[node.idx].detourKm / 2);
      const minDeparture = Math.min(95, Math.max(lastStep.arrivalSoc, targetArrival + finalLeg));
      // Reject a final stop that adds (almost) nothing: the previous stop
      // was the real last stop and that plan is already in the search.
      if (minDeparture <= 95 && minDeparture > lastStep.arrivalSoc + 2) {
        const trimmed = chargingMinutes({
          usableKwh: vehicle.usable_battery_kwh, fromSoc: lastStep.arrivalSoc,
          toSoc: minDeparture, peakKw: lastStep.cand.effectiveKw,
          curve: vehicle.charging_curve_json,
        });
        const arrival = minDeparture - finalLeg;
        if (arrival >= input.reserveSoc) {
          const cost = node.cost - (lastStep.chargeMinutes - trimmed.minutes)
            + tinyTopUpPenaltyMin(lastStep.arrivalSoc, minDeparture) * 0.5
            + Math.max(0, targetArrival - arrival) * 3;
          if (!goal || cost < goal.cost)
            goal = { node, arrivalSoc: arrival, cost,
              lastDeparture: minDeparture, lastMinutes: trimmed.minutes,
              lastEnergy: trimmed.energyKwh };
        }
      }
    }
    if (node.stopsUsed >= maxStops) continue;
    if (goal && node.cost - 60 >= goal.cost) continue;

    for (let j = node.idx + 1; j < candidates.length; j++) {
      const cand = candidates[j];
      if (cand.alongKm <= fromKm) continue;
      // A leg longer than a full usable battery can never be driven; stop
      // scanning once even 95% departure cannot reach further candidates.
      if (legSoc(fromKm, cand.alongKm, 0) > 95 - input.reserveSoc &&
          node.socAtDeparture - legSoc(fromKm, cand.alongKm, cand.detourKm / 2) < input.reserveSoc)
        break;
      const extra = (node.idx === -1 ? 0 : candidates[node.idx].detourKm / 2) + cand.detourKm / 2;
      const arrivalSoc = node.socAtDeparture - legSoc(fromKm, cand.alongKm, extra);
      if (arrivalSoc < input.reserveSoc) continue;
      // Departure needed to skip ahead (~120km+) or reach the destination,
      // not merely the next charger — this is what prevents hop-by-hop
      // tiny top-ups on dense corridors.
      let reachKm = totalKm;
      for (let k = j + 1; k < candidates.length; k++) {
        if (candidates[k].alongKm >= cand.alongKm + 120) { reachKm = candidates[k].alongKm; break; }
        reachKm = candidates[k].alongKm;
      }
      // +4% buffer so arrival at the next stop sits above reserve, not on it
      // (also covers the next station's detour half, unknown here).
      let needed = input.reserveSoc + 4 + legSoc(cand.alongKm, Math.min(reachKm, totalKm), cand.detourKm / 2);
      if (needed > 95) {
        const nextKm = j + 1 < candidates.length ? candidates[j + 1].alongKm : totalKm;
        needed = input.reserveSoc + 4 + legSoc(cand.alongKm, Math.min(nextKm, totalKm), cand.detourKm / 2);
        if (needed > 95) continue; // gap too large even at 95%
      }
      // Arriving nearly full means this stop is pointless unless the next
      // gap genuinely demands a near-full battery (sparse corridor).
      if (arrivalSoc > 72 && needed < arrivalSoc + 12) continue;
      const { departure, minutes, energy } = chargeTo(cand, arrivalSoc, needed);
      if (departure - arrivalSoc < 8 && needed <= arrivalSoc) continue;
      const penalty = VERIFICATION_PENALTY[cand.station.verification_status] ?? 15;
      const confidencePenalty =
        (100 - verificationPercent(cand.station.verification_status, cand.station.confidence_score)) * 0.15;
      const edgeCost = minutes + (cand.detourKm / 35) * 60 + cand.detourKm * 1.5
        + STOP_PENALTY_MIN + penalty + confidencePenalty
        + tinyTopUpPenaltyMin(arrivalSoc, departure)
        + Math.max(0, 18 - arrivalSoc) * 2 - cand.amenityScore;
      const key = `${j}:${node.stopsUsed + 1}`;
      const newCost = node.cost + edgeCost;
      if (bestSeen.has(key) && bestSeen.get(key)! <= newCost) continue;
      if (goal && newCost - 60 >= goal.cost) continue;
      bestSeen.set(key, newCost);
      heapPush({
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

  // Final stop already trimmed to the minimum for target arrival in search.
  const path = goal.node.path.map((p) => ({ ...p }));
  const last = path[path.length - 1];
  last.departureSoc = goal.lastDeparture;
  last.chargeMinutes = goal.lastMinutes;
  last.energyAdded = goal.lastEnergy;
  const arrivalSoc = goal.arrivalSoc;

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
        verification_percent: verificationPercent(c.station.verification_status, c.station.confidence_score),
        is_verified: isVerifiedStatus(c.station.verification_status),
        is_open_24_hours: isOpen24Hours(c.station.opening_hours),
      }));
    return {
      station: p.cand.station, connector: p.cand.connector, effectiveKw: p.cand.effectiveKw,
      alongKm: p.cand.alongKm, detourKm: p.cand.detourKm,
      arrivalSoc: p.arrivalSoc, departureSoc: p.departureSoc,
      energyAddedKwh: p.energyAdded, chargeMinutes: p.chargeMinutes,
      reason:
        `${p.cand.connector.connector_type} at up to ${round(p.cand.effectiveKw, 1)} kW effective, ` +
        `${round(p.cand.detourKm, 1)} km detour, ${verificationPercent(p.cand.station.verification_status, p.cand.station.confidence_score)}% verified (${p.cand.station.verification_status.replace(/_/g, " ")}).` +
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
