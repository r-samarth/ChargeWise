import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { StationMap } from "../components/StationMap";
import { StatusAlert } from "../components/StatusAlert";
import { AvailabilityBadge, VerificationBadge } from "../components/VerificationBadge";
import { SOUTH_INDIA_STATE_CENTERS } from "../constants/southIndiaPlaces";
import { apiRequest } from "../lib/api";
import type { Operator, StationList, StationRegions } from "../types/api";

const FALLBACK_STATES = [
  "Karnataka",
  "Tamil Nadu",
  "Kerala",
  "Andhra Pradesh",
  "Telangana",
  "Puducherry",
];

export function StationsExplorerPage() {
  const [q, setQ] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [district, setDistrict] = useState("");
  const [operator, setOperator] = useState("");
  const [connectorType, setConnectorType] = useState("");
  const [minPower, setMinPower] = useState("");
  const [verification, setVerification] = useState("");
  const [page, setPage] = useState(1);

  const { data: operators = [] } = useQuery({
    queryKey: ["operators"],
    queryFn: () => apiRequest<Operator[]>("/operators"),
  });

  const { data: regions } = useQuery({
    queryKey: ["station-regions"],
    queryFn: () => apiRequest<StationRegions>("/stations/regions"),
  });

  const availableStates = useMemo(
    () => (regions?.states.length ? regions.states : FALLBACK_STATES),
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
  if (q) queryParams.set("q", q);
  if (stateFilter) queryParams.set("state", stateFilter);
  if (district) queryParams.set("district", district);
  if (operator) queryParams.set("operator", operator);
  if (connectorType) queryParams.set("connector_type", connectorType);
  if (minPower) queryParams.set("min_power_kw", minPower);
  if (verification) queryParams.set("verification_status", verification);
  queryParams.set("page", String(page));
  queryParams.set("page_size", "320");

  const { data, isLoading, error } = useQuery({
    queryKey: ["stations", queryParams.toString()],
    queryFn: () => apiRequest<StationList>(`/stations?${queryParams.toString()}`),
  });

  const stations = data?.items || [];
  const mapConfig =
    SOUTH_INDIA_STATE_CENTERS[stateFilter || "ALL"] || SOUTH_INDIA_STATE_CENTERS.ALL;

  const handleStateSelect = (nextState: string) => {
    setStateFilter(nextState);
    setDistrict("");
    setPage(1);
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="space-y-1.5">
        <span className="cw-eyebrow">South India Registry &amp; Trust Filter</span>
        <h1 className="text-[28px] sm:text-[34px] font-bold text-[#0F172A] leading-tight">
          South India Charging Station Explorer
        </h1>
        <p className="text-[15px] text-[#475569]">
          Filter across Karnataka, Tamil Nadu, Kerala, Andhra Pradesh, Telangana, and Puducherry by state, district, operator, connector, and trust tier.
        </p>
      </div>

      {/* Quick State Filter Pills */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by state">
        <button
          type="button"
          onClick={() => handleStateSelect("")}
          className={
            stateFilter === ""
              ? "cw-btn-primary !py-1.5 !px-3.5"
              : "cw-btn-secondary !py-1.5 !px-3.5"
          }
        >
          All South India
          {regions?.counts_by_state && (
            <span className="ml-1 cw-num opacity-80">
              ({Object.values(regions.counts_by_state).reduce((a, b) => a + b, 0)})
            </span>
          )}
        </button>
        {availableStates.map((st) => (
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
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
            aria-hidden="true"
          />
        </div>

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
          {data ? `Showing ${stations.length} of ${data.total} matching stations` : "Loading..."}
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
        />
      )}

      {/* Map */}
      <div className="cw-card p-3.5">
        <StationMap
          stations={stations}
          center={mapConfig.center}
          zoom={mapConfig.zoom}
          height="440px"
        />
      </div>

      {/* Station Cards */}
      {isLoading ? (
        <div className="cw-card p-6 text-[#475569]">Loading stations...</div>
      ) : stations.length === 0 ? (
        <div className="cw-card p-9 text-center">
          <p className="text-[15px] text-[#475569]">
            No stations matched your filters. Try clearing state, district, or connector filters.
          </p>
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
                  <VerificationBadge status={s.verification_status} />
                  <AvailabilityBadge
                    status={s.connectors[0]?.availability_status || "unknown"}
                  />
                </div>
                <h2 className="text-[17.5px] font-bold text-[#0F172A] leading-snug">{s.name}</h2>
                <p className="text-[13px] font-medium text-[#334155]">
                  {s.operator?.name || "Independent"} · {s.city}, {s.district}, {s.state}
                </p>
                <p className="text-[13px] text-[#64748B] line-clamp-2 leading-relaxed">{s.address}</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {s.connectors.map((c) => (
                    <span key={c.id} className="cw-pill cw-pill-accent cw-num">
                      {c.connector_type}{" "}
                      {c.power_kw ? `· ${c.power_kw} kW` : "· Power unknown"}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/75">
                <span className="text-[12px] text-[#64748B] truncate">
                  {s.pricing_verified && s.pricing_info ? s.pricing_info : "Pricing unverified"}
                </span>
                <Link to={`/stations/${s.id}`} className="cw-btn-primary !py-1.5 !px-3.5 shrink-0">
                  Details
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {data && data.total > data.page_size && (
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
            Page {page} of {Math.ceil(data.total / data.page_size)}
          </span>
          <button
            type="button"
            disabled={page * data.page_size >= data.total}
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
