import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { StationMap, type MapBounds } from "../components/StationMap";
import { StatusAlert } from "../components/StatusAlert";
import { AvailabilityBadge, OpeningHoursBadge, VerificationBadge, VerificationPercentBadge } from "../components/VerificationBadge";
import { INDIA_STATES, STATIONS_PAGE_SIZE, stateViewport } from "../constants/indiaStates";
import { apiRequest } from "../lib/api";
import type { Operator, StationList, StationRegions } from "../types/api";

// Every state/UT is selectable even before stations exist there (honest empty state).
const FALLBACK_STATES = INDIA_STATES.map((s) => s.name);

export function StationsExplorerPage() {
  const [q, setQ] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [district, setDistrict] = useState("");
  const [operator, setOperator] = useState("");
  const [connectorType, setConnectorType] = useState("");
  const [minPower, setMinPower] = useState("");
  const [verification, setVerification] = useState("");
  const [page, setPage] = useState(1);
  const [debouncedQ, setDebouncedQ] = useState("");
  const [pendingBounds, setPendingBounds] = useState<MapBounds | null>(null);
  const [appliedBounds, setAppliedBounds] = useState<MapBounds | null>(null);
  useEffect(() => { const id = setTimeout(() => { setDebouncedQ(q.trim()); setPage(1); }, 350); return () => clearTimeout(id); }, [q]);

  const { data: operators = [] } = useQuery({
    queryKey: ["operators"],
    queryFn: ({ signal }) => apiRequest<Operator[]>("/operators", { signal }),
    staleTime: 5 * 60_000,
  });

  const { data: regions } = useQuery({
    queryKey: ["station-regions"],
    queryFn: ({ signal }) => apiRequest<StationRegions>("/stations/regions", { signal }),
    staleTime: 5 * 60_000,
  });

  const availableStates = FALLBACK_STATES;
  const statesWithStations = useMemo(
    () => availableStates.filter((s) => (regions?.counts_by_state?.[s] ?? 0) > 0),
    [regions]
  );

  const availableDistricts = useMemo(() => {
    if (!regions) return [];
    if (stateFilter && regions.districts_by_state[stateFilter]) {
      return regions.districts_by_state[stateFilter];
    }
    const all = new Set<string>();
    Object.values(regions.districts_by_state).forEach((list) =>
      list.forEach((d) => all.add(d))
    );
    return Array.from(all).sort();
  }, [regions, stateFilter]);

  const queryParams = new URLSearchParams();
  if (debouncedQ) queryParams.set("q", debouncedQ);
  if (stateFilter) queryParams.set("state", stateFilter);
  if (district) queryParams.set("district", district);
  if (operator) queryParams.set("operator", operator);
  if (connectorType) queryParams.set("connector_type", connectorType);
  if (minPower) queryParams.set("min_power_kw", minPower);
  if (verification) queryParams.set("verification_status", verification);
  queryParams.set("page", String(page));
  queryParams.set("page_size", String(STATIONS_PAGE_SIZE));
  // Viewport (bbox) fetch: backend honoring min/max lat/lon returns only this area.
  if (appliedBounds) {
    queryParams.set("min_lat", appliedBounds.minLat.toFixed(5));
    queryParams.set("max_lat", appliedBounds.maxLat.toFixed(5));
    queryParams.set("min_lon", appliedBounds.minLon.toFixed(5));
    queryParams.set("max_lon", appliedBounds.maxLon.toFixed(5));
  }

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["stations", queryParams.toString()],
    queryFn: ({ signal }) => apiRequest<StationList>(`/stations?${queryParams.toString()}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const clearFilters = () => { setQ(""); setStateFilter(""); setDistrict(""); setOperator(""); setConnectorType(""); setMinPower(""); setVerification(""); setAppliedBounds(null); setPendingBounds(null); setPage(1); };

  const stations = data?.items || [];
  const mapConfig = stateViewport(stateFilter);

  const handleStateSelect = (nextState: string) => {
    setStateFilter(nextState);
    setDistrict("");
    setPage(1);
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="space-y-1.5">
        <span className="cw-eyebrow">Pan-India Registry &amp; Trust Filter</span>
        <h1 className="text-[28px] sm:text-[34px] font-bold text-[#0F172A] leading-tight">
          India Charging Station Explorer
        </h1>
        <p className="text-[15px] text-[#475569]">
          Filter across every Indian state and UT by district, operator, connector, and trust tier. Stations load one page at a time.
        </p>
      </div>

      {/* Quick State Filter Pills */}
      <div className="flex gap-2 overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Filter by state">
        <button
          type="button"
          onClick={() => handleStateSelect("")}
          className={
            stateFilter === ""
              ? "cw-btn-primary !py-1.5 !px-3.5"
              : "cw-btn-secondary !py-1.5 !px-3.5"
          }
        >
          All India
          {regions?.counts_by_state && (
            <span className="ml-1 cw-num opacity-80">
              ({Object.values(regions.counts_by_state).reduce((a, b) => a + b, 0)})
            </span>
          )}
        </button>
        {statesWithStations.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => handleStateSelect(st)}
            className={
              stateFilter === st
                ? "cw-btn-primary !py-1.5 !px-3.5"
                : "cw-btn-secondary !py-1.5 !px-3.5"
            }
          >
            {st}
            {regions?.counts_by_state?.[st] !== undefined && (
              <span className="ml-1 cw-num opacity-80">
                ({regions.counts_by_state[st]})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Filters */}
      <section className="cw-card p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <label htmlFor="station-search" className="sr-only">
            Search stations
          </label>
          <input
            id="station-search"
            className="cw-input !pl-10"
            placeholder="Search city, highway, station, or state..."
            value={q}
onChange={(e) => setQ(e.target.value)}
          />
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
            aria-hidden="true"
          />
        </div>

        <select aria-label="Filter by state or union territory" className="cw-input" value={stateFilter} onChange={(e) => handleStateSelect(e.target.value)}>
          <option value="">All States &amp; UTs</option>
          {availableStates.map((st) => (<option key={st} value={st}>{st}{regions?.counts_by_state?.[st] ? ` (${regions.counts_by_state[st]})` : ""}</option>))}
        </select>
        <select
          aria-label="Filter by district"
          className="cw-input"
          value={district}
          onChange={(e) => {
            setDistrict(e.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {stateFilter ? `All Districts in ${stateFilter}` : "All Districts (100+)"}
          </option>
          {availableDistricts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by operator"
          className="cw-input"
          value={operator}
          onChange={(e) => {
            setOperator(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Operators</option>
          {operators.map((op) => (
            <option key={op.id} value={op.slug}>
              {op.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by connector type"
          className="cw-input"
          value={connectorType}
          onChange={(e) => {
            setConnectorType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Connectors</option>
          <option value="CCS2">CCS2 (DC Fast)</option>
          <option value="TYPE_2">Type 2 (AC)</option>
          <option value="ATHER_PROPRIETARY">Ather 2W</option>
          <option value="TYPE_6">Type 6 (Ola 2W)</option>
          <option value="BHARAT_AC_001">Bharat AC-001</option>
          <option value="BHARAT_DC_001">Bharat DC-001</option>
          <option value="CHADEMO">CHAdeMO</option>
        </select>

        <select
          aria-label="Filter by verification status"
          className="cw-input"
          value={verification}
          onChange={(e) => {
            setVerification(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Any Verification</option>
          <option value="operational_status_verified">Operational Verified</option>
          <option value="location_verified">Location Verified</option>
          <option value="listed">Listed (Unverified)</option>
        </select>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] font-medium text-[#475569] cw-num">
          {data ? `Showing ${stations.length}${data.total != null ? ` of ${data.total}` : ""} matching stations (page ${page})${isFetching ? " · updating…" : ""}` : "Loading…"}
        </p>
        <div className="flex items-center gap-2.5">
          <label htmlFor="minPower" className="text-[13px] font-medium text-[#475569]">
            Min kW:
          </label>
          <select
            id="minPower"
            className="cw-input !w-auto !py-1.5"
            value={minPower}
            onChange={(e) => {
              setMinPower(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Any</option>
            <option value="22">22+ kW</option>
            <option value="50">50+ kW</option>
            <option value="60">60+ kW</option>
            <option value="120">120+ kW</option>
          </select>
        </div>
      </div>

      {error && (
        <StatusAlert
          title="Could not load stations"
          message={(error as Error).message}
          variant="error"
          action={<button type="button" className="cw-btn-secondary" onClick={() => void refetch()}>Retry</button>}
        />
      )}

      {/* Map */}
      <div className="cw-card p-3.5">
        <StationMap stations={stations} center={mapConfig.center} zoom={mapConfig.zoom} height="440px" onViewportChange={setPendingBounds} />
        <div className="flex flex-wrap items-center gap-2 pt-3">
          <button type="button" className="cw-btn-secondary !py-1.5 !px-3.5" disabled={!pendingBounds} onClick={() => { setAppliedBounds(pendingBounds); setPage(1); }}>Search this map area</button>
          {appliedBounds && <button type="button" className="cw-btn-secondary !py-1.5 !px-3.5" onClick={() => { setAppliedBounds(null); setPage(1); }}>Clear map area</button>}
          <span className="text-[12px] text-[#64748B]">Pan/zoom, then search the visible area — results stay paginated.</span>
        </div>
      </div>

      {/* Station Cards */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" aria-busy="true" aria-label="Loading stations">
          {Array.from({ length: 6 }).map((_, i) => (<div key={i} className="cw-card p-5 space-y-3"><div className="h-5 w-2/3 rounded bg-slate-200/70 animate-pulse" /><div className="h-4 w-full rounded bg-slate-200/60 animate-pulse" /><div className="h-4 w-1/2 rounded bg-slate-200/60 animate-pulse" /></div>))}
        </div>
      ) : stations.length === 0 && !error ? (
        <div className="cw-card p-9 text-center space-y-3">
          <p className="text-[15px] text-[#475569]">No stations matched{stateFilter ? ` in ${stateFilter}` : ""} yet. Coverage is expanding across India — try another state or clear filters.</p>
          <button type="button" className="cw-btn-secondary" onClick={clearFilters}>Clear all filters</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {stations.map((s) => (
            <article
              key={s.id}
              className="cw-card cw-card-interactive p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  <VerificationBadge status={s.verification_status} confidenceScore={s.confidence_score} auditVerdict={s.audit_verdict} />
                  {s.audit_verdict == null && <VerificationPercentBadge confidenceScore={s.confidence_score} />}
                  <OpeningHoursBadge openingHours={s.opening_hours} />
                  <AvailabilityBadge
                    status={s.connectors[0]?.availability_status || "unknown"}
                  />
                </div>
                <h2 className="text-[17.5px] font-bold text-[#0F172A] leading-snug">{s.name}</h2>
                <p className="text-[13px] font-medium text-[#334155]">
                  {s.operator?.name || "Independent"} · {s.city}, {s.district}, {s.state}
                </p>
                <p className="text-[13px] text-[#64748B] line-clamp-2 leading-relaxed">{s.address}</p>
                {s.trust_note && <p className="text-[12px] text-[#64748B] leading-relaxed">{s.trust_note}</p>}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {s.connectors.map((c) => (
                    <span key={c.id} className="cw-pill cw-pill-accent cw-num">
                      {c.connector_type}{" "}
                      {s.audit_verdict != null
                        ? c.power_semantics === "per_connector" && c.power_kw
                          ? `· ${c.power_kw} kW/connector`
                          : c.power_semantics === "aggregate" && c.power_kw
                            ? `· aggregate ${c.power_kw} kW`
                            : "· per-gun power unknown"
                        : c.power_kw ? `· ${c.power_kw} kW` : "· Power unknown"}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/75">
                <span className="text-[12px] text-[#64748B] truncate">
                  {s.pricing_verified && s.pricing_info ? s.pricing_info : "Pricing unknown / unverified"}
                </span>
                <Link to={`/stations/${s.id}`} className="cw-btn-primary !py-1.5 !px-3.5 shrink-0">
                  Details
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {data && (data.has_next || page > 1) && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="cw-btn-secondary"
          >
            Previous
          </button>
          <span className="text-[13.5px] font-medium text-[#475569] cw-num">
            Page {page}{data.total != null ? ` of ${Math.ceil(data.total / data.page_size)}` : ""}
          </span>
          <button
            type="button"
            disabled={!data.has_next}
            onClick={() => setPage((p) => p + 1)}
            className="cw-btn-secondary"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
