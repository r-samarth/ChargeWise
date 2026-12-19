import L, { type LatLngBounds } from "leaflet";
import { useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { Link } from "react-router-dom";

type StationTuple = [number, string, number, number, string, string, string, boolean];
interface StaticStation {
  number: number;
  id: string;
  latitude: number;
  longitude: number;
  name: string;
  city: string;
  state: string;
  active: boolean;
}
interface Viewport {
  south: number;
  north: number;
  west: number;
  east: number;
  zoom: number;
}
interface Cluster {
  key: string;
  latitude: number;
  longitude: number;
  stations: StaticStation[];
}

const DATA_PARTS = 6;
const TOTAL_STATIONS = 29_684;
const INDIA_BOUNDS: [[number, number], [number, number]] = [[5.5, 67], [37.8, 98.5]];
const INITIAL_VIEWPORT: Viewport = {
  south: 5.5, north: 37.8, west: 67, east: 98.5, zoom: 4.6,
};

function stationIcon(number: number, active: boolean) {
  return L.divIcon({
    className: "cw-static-station-icon",
    html: `<span style="display:flex;align-items:center;justify-content:center;width:27px;height:27px;border:2px solid #fff;border-radius:50%;background:${active ? "#1d4ed8" : "#475569"};color:#fff;font:700 10px/1 Inter, sans-serif;box-shadow:0 2px 8px #0f172a66">${number}</span>`,
    iconSize: [27, 27],
    iconAnchor: [13.5, 13.5],
  });
}

function clusterIcon(count: number) {
  const label = count > 999 ? `${(count / 1000).toFixed(1)}k` : String(count);
  const diameter = count > 999 ? 44 : count > 99 ? 40 : 34;
  return L.divIcon({
    className: "cw-static-cluster-icon",
    html: `<span style="display:flex;align-items:center;justify-content:center;width:${diameter}px;height:${diameter}px;border:2px solid #fff;border-radius:50%;background:#1d4ed8;color:#fff;font:700 11px/1 Inter, sans-serif;box-shadow:0 3px 12px #0f172a66">${label}</span>`,
    iconSize: [diameter, diameter],
    iconAnchor: [diameter / 2, diameter / 2],
  });
}

function ViewportSync({ onChange }: { onChange: (viewport: Viewport) => void }) {
  const map = useMap();
  useEffect(() => {
    const bounds = map.getBounds();
    onChange({
      south: bounds.getSouth(), north: bounds.getNorth(),
      west: bounds.getWest(), east: bounds.getEast(), zoom: map.getZoom(),
    });
  }, [map, onChange]);
  useMapEvents({
    moveend: (event) => {
      const bounds: LatLngBounds = event.target.getBounds();
      onChange({
        south: bounds.getSouth(), north: bounds.getNorth(),
        west: bounds.getWest(), east: bounds.getEast(), zoom: event.target.getZoom(),
      });
    },
    zoomend: (event) => {
      const bounds: LatLngBounds = event.target.getBounds();
      onChange({
        south: bounds.getSouth(), north: bounds.getNorth(),
        west: bounds.getWest(), east: bounds.getEast(), zoom: event.target.getZoom(),
      });
    },
  });
  return null;
}

function ZoomToCluster({ cluster }: { cluster: Cluster }) {
  const map = useMap();
  return (
    <div className="min-w-[150px] space-y-2 text-center">
      <p className="m-0 text-sm font-semibold text-slate-900">
        {cluster.stations.length.toLocaleString("en-IN")} charging stations
      </p>
      <p className="m-0 text-xs text-slate-600">Zoom in to see numbered station locations.</p>
      <button
        type="button"
        className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white"
        onClick={() => map.setView([cluster.latitude, cluster.longitude], Math.min(map.getZoom() + 2, 13))}
      >
        Zoom into this area
      </button>
    </div>
  );
}

export function StaticIndiaMap() {
  const [stations, setStations] = useState<StaticStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [viewport, setViewport] = useState<Viewport>(INITIAL_VIEWPORT);

  useEffect(() => {
    let active = true;
    const requests = Array.from({ length: DATA_PARTS }, (_, index) =>
      fetch(`/data/india-stations-${String(index + 1).padStart(2, "0")}.json`).then((response) => {
        if (!response.ok) throw new Error("Station snapshot could not be loaded");
        return response.json() as Promise<StationTuple[]>;
      })
    );
    Promise.all(requests)
      .then((parts) => {
        if (!active) return;
        const all = parts.flat().map(([number, id, latitude, longitude, name, city, state, active]) => ({
          number, id, latitude, longitude, name, city, state, active,
        }));
        setStations(all);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const visibleStations = useMemo(() => stations.filter((station) =>
    station.latitude >= viewport.south - 0.2 &&
    station.latitude <= viewport.north + 0.2 &&
    station.longitude >= viewport.west - 0.2 &&
    station.longitude <= viewport.east + 0.2
  ), [stations, viewport]);

  const clusters = useMemo(() => {
    if (viewport.zoom >= 10) return [];
    const cell = viewport.zoom <= 5 ? 1.2 : viewport.zoom <= 6 ? 0.65 : viewport.zoom <= 7 ? 0.32 : 0.14;
    const buckets = new Map<string, StaticStation[]>();
    for (const station of visibleStations) {
      const latCell = Math.floor(station.latitude / cell);
      const lonCell = Math.floor(station.longitude / cell);
      const key = `${latCell}:${lonCell}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(station);
      else buckets.set(key, [station]);
    }
    const result: Cluster[] = [];
    for (const [key, bucket] of buckets) {
      if (bucket.length === 1) continue;
      result.push({
        key,
        latitude: bucket.reduce((sum, station) => sum + station.latitude, 0) / bucket.length,
        longitude: bucket.reduce((sum, station) => sum + station.longitude, 0) / bucket.length,
        stations: bucket,
      });
    }
    return result;
  }, [visibleStations, viewport.zoom]);

  const clusteredNumbers = useMemo(() => {
    const numbers = new Set<number>();
    for (const cluster of clusters) for (const station of cluster.stations) numbers.add(station.number);
    return numbers;
  }, [clusters]);

  const individualStations = useMemo(() => {
    if (viewport.zoom < 10) return visibleStations.filter((station) => !clusteredNumbers.has(station.number));
    return visibleStations;
  }, [visibleStations, clusteredNumbers, viewport.zoom]);

  return (
    <div className="overflow-hidden rounded-[16px] border border-slate-700/80 bg-[#0B1728] text-white">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">India charging network</p>
          <p className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl">{(stations.length || TOTAL_STATIONS).toLocaleString("en-IN")}</p>
          <p className="text-xs text-slate-400">station coordinates in a static snapshot</p>
        </div>
        <div className="rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-right">
          <p className="text-sm font-semibold text-blue-300">Pan-India</p>
          <p className="text-[10px] uppercase tracking-wider text-slate-400">28 States · 8 UTs</p>
        </div>
      </div>

      <div className="relative h-[340px] w-full bg-[#dbeafe] sm:h-[390px]">
        <MapContainer
          bounds={INDIA_BOUNDS}
          maxBounds={INDIA_BOUNDS}
          maxBoundsViscosity={0.75}
          minZoom={4}
          maxZoom={16}
          scrollWheelZoom
          preferCanvas
          style={{ height: "100%", width: "100%" }}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url={import.meta.env.VITE_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png"}
            maxZoom={19}
          />
          <ViewportSync onChange={setViewport} />
          {clusters.map((cluster) => (
            <Marker key={cluster.key} position={[cluster.latitude, cluster.longitude]} icon={clusterIcon(cluster.stations.length)}>
              <Popup><ZoomToCluster cluster={cluster} /></Popup>
            </Marker>
          ))}
          {individualStations.map((station) => (
            <Marker key={station.id} position={[station.latitude, station.longitude]} icon={stationIcon(station.number, station.active)}>
              <Popup>
                <div className="w-[min(250px,70vw)] space-y-1 text-[13px] text-slate-900">
                  <p className="m-0 text-[11px] font-semibold uppercase tracking-wide text-blue-700">Station #{station.number.toLocaleString("en-IN")} · {station.active ? "Active listing" : "Inactive listing"}</p>
                  <p className="m-0 font-semibold">{station.name}</p>
                  <p className="m-0 text-slate-600">{[station.city, station.state].filter(Boolean).join(", ")}</p>
                  <Link to={`/stations/${station.id}`} className="mt-2 inline-flex rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white">
                    View station
                  </Link>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
        <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[10px] font-medium text-slate-700 shadow-sm">
          {loading ? "Loading static station snapshot…" : `${visibleStations.length.toLocaleString("en-IN")} stations in view`}
        </div>
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[10px] text-slate-700 shadow-sm">
          {viewport.zoom >= 10 ? "Numbered stations · tap a marker for details" : "Numbered clusters · zoom in to reveal stations"}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/80 bg-slate-900/80 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400"><span>Static station snapshot · Not live charger availability</span><span><b className="text-blue-400">●</b> Active listing</span><span><b className="text-slate-300">●</b> Inactive listing</span></div>
        <span className="text-[10px] font-medium text-blue-300">All {TOTAL_STATIONS.toLocaleString("en-IN")} locations included</span>
      </div>
      {loadError && (
        <p className="border-t border-amber-400/30 bg-amber-950/40 px-4 py-2 text-xs text-amber-200">
          The offline station snapshot could not be loaded. Please refresh to try again.
        </p>
      )}
    </div>
  );
}
