import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BatteryCharging,
  Coffee,
  Compass,
  MapPin,
  Mountain,
  PlugZap,
  Route,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { Link } from "react-router-dom";
import { IndiaGlowMap } from "../components/IndiaGlowMap";
import { StationMap } from "../components/StationMap";
import { INDIA_CENTER, LANDING_PREVIEW_SIZE } from "../constants/indiaStates";
import { apiRequest } from "../lib/api";
import type { StationList } from "../types/api";

// Pan-India registry snapshot shown in the hero (live total is also shown
// verbatim in the map-preview section below, straight from the API).
const PAN_INDIA_STATIONS = "29,682";
const PAN_INDIA_STATES_UTS = "36";

const TOP_STATES: Array<{ name: string; count: number }> = [
  { name: "Karnataka", count: 6153 },
  { name: "Maharashtra", count: 4208 },
  { name: "Uttar Pradesh", count: 2336 },
  { name: "Delhi", count: 2045 },
  { name: "Tamil Nadu", count: 1869 },
  { name: "Rajasthan", count: 1514 },
  { name: "Kerala", count: 1483 },
  { name: "Gujarat", count: 1214 },
];

const FEATURES = [
  {
    icon: Mountain,
    tint: "bg-[#DBEAFE] text-[#1D4ED8]",
    title: "Deterministic Energy & Ghat Modeling",
    body: "Usable kWh, CCCV charging taper, and Western Ghats climb vs regenerative descent — modelled, not guessed.",
  },
  {
    icon: ShieldCheck,
    tint: "bg-[#CCFBF1] text-[#0F766E]",
    title: "Verification You Can See",
    body: "Listed registry entries are never dressed up as verified. Unknown status is never labelled available.",
  },
  {
    icon: PlugZap,
    tint: "bg-[#E0E7FF] text-[#3730A3]",
    title: "Connector-Aware Stops",
    body: "CCS2, Type 2 and more, matched to your car and its real DC charging curve before you set off.",
  },
  {
    icon: Coffee,
    tint: "bg-[#FEF3C7] text-[#B45309]",
    title: "Family Amenities Nearby",
    body: "Restaurants, restrooms, cafes and hospitals near chargers, so a charging halt feels like a break.",
  },
  {
    icon: Route,
    tint: "bg-[#DBEAFE] text-[#1D4ED8]",
    title: "Corridor-First Planning",
    body: "Highway runs planned stop by stop with a backup charger in reach — not one pin and a prayer.",
  },
  {
    icon: BatteryCharging,
    tint: "bg-[#CCFBF1] text-[#0F766E]",
    title: "Operator Handoff",
    body: "Verified Play Store, App Store and support links for 28+ Indian EV operators, one tap away.",
  },
];

const STEPS = [
  {
    title: "Tell us your EV & route",
    body: "Pick your car and where you're headed — Mysuru to Mangaluru, or Delhi to Jaipur.",
  },
  {
    title: "We model energy & stops",
    body: "Elevation, taper and connector fit decide where you charge, and for how long.",
  },
  {
    title: "Drive with a backup plan",
    body: "Every stop shows its verification level and a fallback charger nearby. No surprises.",
  },
];

const CORRIDORS = ["NH-44", "NH-48", "NH-16", "NH-65", "NH-66", "NH-544", "NH-275", "Ooty Ghats", "Munnar Ghats"];

const fmt = (n: number) => n.toLocaleString("en-IN");

export function LandingPage() {
  // Preview only: one small page, never the whole registry (stability on free tier).
  const { data: stationData, isLoading, error, refetch } = useQuery({
    queryKey: ["landing-stations-preview"],
    queryFn: ({ signal }) => apiRequest<StationList>(`/stations?page=1&page_size=${LANDING_PREVIEW_SIZE}`, { signal }),
    staleTime: 5 * 60_000,
  });

  const stations = stationData?.items || [];
  const totalStations = stationData?.total ?? stations.length;
  const maxStateCount = TOP_STATES[0].count;

  return (
    <div className="overflow-x-clip">
      {/* ───────────────────────── Hero ───────────────────────── */}
      <section
        className="relative overflow-hidden text-white"
        style={{
          background:
            "radial-gradient(720px 420px at 88% -10%, rgba(20,184,166,0.42), transparent 62%)," +
            "radial-gradient(680px 460px at -12% 8%, rgba(37,99,235,0.55), transparent 60%)," +
            "linear-gradient(158deg, #020617 0%, #081A3A 46%, #06303D 100%)",
        }}
      >
        {/* faint blueprint grid */}
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(148,197,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(148,197,255,0.5) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage: "radial-gradient(ellipse 90% 75% at 50% 32%, black 30%, transparent 78%)",
            WebkitMaskImage: "radial-gradient(ellipse 90% 75% at 50% 32%, black 30%, transparent 78%)",
          }}
        />
        <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 pt-10 pb-12 sm:pt-16 sm:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center">
            <div className="lg:col-span-7 space-y-5 sm:space-y-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 backdrop-blur px-3.5 py-1.5 text-[12px] sm:text-[12.5px] font-semibold tracking-wide text-[#BAE6FD]">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-300 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-teal-300" />
                </span>
                Pan-India EV Intelligence · {PAN_INDIA_STATIONS} stations live
              </span>

              <p
                className="text-[15px] sm:text-[17px] font-bold tracking-[0.14em] uppercase text-[#5EEAD4]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Go farther. Charge smarter.
              </p>

              <h1
                className="text-[40px] leading-[1.02] sm:text-[62px] lg:text-[70px] font-extrabold tracking-[-0.03em] bg-clip-text text-transparent"
                style={{
                  fontFamily: "var(--font-display)",
                  backgroundImage: "linear-gradient(96deg, #FFFFFF 18%, #BAE6FD 58%, #5EEAD4 100%)",
                }}
              >
                Plan EV journeys across India with verified charging trust.
              </h1>

              <p className="text-[16px] sm:text-[17.5px] leading-[1.65] text-[#CBD5E1] max-w-[560px]">
                ChargeWise replaces range anxiety and unverified maps with connector-aware routing,
                Ghat elevation energy math, family-friendly stop amenities, and transparent station
                provenance — unverified stations are labelled as such, never dressed up as verified.
              </p>

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <Link
                  to="/plan"
                  className="inline-flex items-center justify-center gap-2 min-h-[54px] px-7 rounded-full text-[16px] font-bold text-white shadow-[0_14px_34px_-10px_rgba(20,184,166,0.65)] transition-transform hover:-translate-y-0.5 active:translate-y-0"
                  style={{ background: "linear-gradient(120deg, #2563EB 0%, #0D9488 100%)", fontFamily: "var(--font-display)" }}
                >
                  <span>Plan a Route</span>
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
                <Link
                  to="/stations"
                  className="inline-flex items-center justify-center gap-2 min-h-[54px] px-7 rounded-full text-[16px] font-bold text-white border border-white/30 bg-white/10 backdrop-blur transition-colors hover:bg-white/20"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  <Compass size={18} aria-hidden="true" />
                  <span>Explore Stations</span>
                </Link>
              </div>

              <p className="flex items-start gap-2 text-[13px] leading-relaxed text-[#94A3B8] max-w-[520px]">
                <ShieldCheck size={16} aria-hidden="true" className="shrink-0 mt-0.5 text-[#5EEAD4]" />
                Honest telemetry: when live CPO availability or station pricing cannot be independently
                verified, ChargeWise states it plainly.
              </p>
            </div>

            {/* Glowing India */}
            <div className="lg:col-span-5">
              <div className="relative rounded-[28px] border border-white/15 bg-white/[0.06] backdrop-blur-md px-4 pt-4 pb-3 shadow-[0_30px_70px_-24px_rgba(2,6,23,0.85)]">
                <IndiaGlowMap className="w-full max-w-[380px] mx-auto h-auto" />
                <div className="flex items-center justify-between gap-3 px-1 pb-1 text-[11.5px] text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin size={13} aria-hidden="true" className="text-[#5EEAD4]" />
                    Delhi to Kanyakumari, one registry
                  </span>
                  <span className="italic">Illustrative map</span>
                </div>
              </div>
            </div>
          </div>

          {/* Glass stat cards */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4 mt-10 sm:mt-12">
            {[
              { value: PAN_INDIA_STATIONS, label: "charging stations mapped" },
              { value: PAN_INDIA_STATES_UTS, label: "states & UTs covered" },
              { value: "0", label: "unverified stations dressed as verified" },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-[22px] border border-white/15 bg-white/[0.08] backdrop-blur-md px-3 py-4 sm:px-6 sm:py-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
              >
                <p
                  className="cw-num text-[26px] sm:text-[42px] leading-none font-extrabold tracking-tight bg-clip-text text-transparent"
                  style={{
                    fontFamily: "var(--font-display)",
                    backgroundImage: "linear-gradient(95deg, #FFFFFF 30%, #5EEAD4 100%)",
                  }}
                >
                  {stat.value}
                </p>
                <p className="mt-1.5 text-[11.5px] sm:text-[13.5px] leading-snug text-[#CBD5E1]">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-14 sm:space-y-20">
        {/* ─────────────────── Live map preview ─────────────────── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-5 space-y-4">
            <span className="cw-eyebrow">Live Registry Preview</span>
            <h2
              className="text-[28px] sm:text-[38px] font-extrabold tracking-[-0.02em] leading-[1.12] text-[#0F172A]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Every pin, with its trust level attached.
            </h2>
            <p className="text-[15.5px] leading-relaxed text-[#475569]">
              A small slice of the registry, loaded lightly — the explorer pages through the full{" "}
              {PAN_INDIA_STATIONS} station by station instead of dumping them all on your phone at once.
            </p>
            <Link to="/stations" className="cw-btn-primary">
              <Compass size={16} aria-hidden="true" />
              <span>Open the Full Explorer</span>
            </Link>
          </div>

          <div className="lg:col-span-7 cw-card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3 px-1">
              <div className="space-y-0.5">
                <p className="text-[14px] font-semibold text-[#0F172A]">Station Map Preview</p>
                <p className="text-[12px] text-[#64748B] cw-num">
                  {isLoading
                    ? "Loading a small preview…"
                    : `Previewing ${stations.length} of ${fmt(totalStations)} mapped stations — the explorer loads page by page, not all at once`}
                </p>
              </div>
              <span className="cw-pill cw-pill-verified shrink-0">
                <Zap size={12} aria-hidden="true" />
                Live
              </span>
            </div>
            {error ? (
              <div className="cw-card-muted p-4 text-[13px] text-[#475569]">
                Could not load the station preview.{" "}
                <button type="button" className="font-semibold text-[#1D4ED8] underline" onClick={() => void refetch()}>
                  Retry
                </button>
              </div>
            ) : isLoading ? (
              <div
                className="h-[300px] sm:h-[350px] rounded-[16px] bg-slate-200/60 animate-pulse"
                aria-busy="true"
                aria-label="Loading station map preview"
              />
            ) : stations.length === 0 ? (
              <div className="cw-card-muted p-4 text-[13px] text-[#475569]">
                No stations returned yet. Try the explorer in a moment.
              </div>
            ) : (
              <StationMap stations={stations} center={INDIA_CENTER} zoom={5} height="350px" />
            )}
          </div>
        </section>

        {/* ─────────────────────── Features ─────────────────────── */}
        <section className="space-y-6">
          <div className="max-w-[680px] space-y-3">
            <span className="cw-eyebrow">Why ChargeWise</span>
            <h2
              className="text-[28px] sm:text-[38px] font-extrabold tracking-[-0.02em] leading-[1.12] text-[#0F172A]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Built for Indian highways, not generic maps.
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="cw-card cw-card-interactive p-6 space-y-3">
                <span className={`w-11 h-11 rounded-2xl inline-flex items-center justify-center shadow-inner ${feature.tint}`}>
                  <feature.icon size={21} aria-hidden="true" />
                </span>
                <h3 className="text-[17.5px] font-bold text-[#0F172A]">{feature.title}</h3>
                <p className="text-[14.5px] leading-relaxed text-[#475569]">{feature.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ──────────────────── How it works ──────────────────── */}
        <section className="space-y-6">
          <div className="max-w-[680px] space-y-3">
            <span className="cw-eyebrow">How It Works</span>
            <h2
              className="text-[28px] sm:text-[38px] font-extrabold tracking-[-0.02em] leading-[1.12] text-[#0F172A]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Three steps to a calmer highway run.
            </h2>
          </div>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5 list-none">
            {STEPS.map((step, i) => (
              <li key={step.title} className="cw-card p-6 space-y-3 relative overflow-hidden">
                <span
                  aria-hidden="true"
                  className="cw-num block text-[52px] leading-none font-extrabold bg-clip-text text-transparent"
                  style={{
                    fontFamily: "var(--font-display)",
                    backgroundImage: "linear-gradient(120deg, #2563EB, #14B8A6)",
                  }}
                >
                  {i + 1}
                </span>
                <h3 className="text-[17.5px] font-bold text-[#0F172A]">{step.title}</h3>
                <p className="text-[14.5px] leading-relaxed text-[#475569]">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ────────────────── State coverage ────────────────── */}
        <section className="space-y-6">
          <div className="max-w-[720px] space-y-3">
            <span className="cw-eyebrow">Coverage</span>
            <h2
              className="text-[28px] sm:text-[38px] font-extrabold tracking-[-0.02em] leading-[1.12] text-[#0F172A]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {PAN_INDIA_STATES_UTS} states &amp; UTs. One honest registry.
            </h2>
            <p className="text-[15.5px] leading-relaxed text-[#475569]">
              The deepest coverage in the country, starting with the states EV drivers ask about most.
              Tap any state to explore its chargers.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {TOP_STATES.map((state) => (
              <Link
                key={state.name}
                to="/stations"
                className="cw-card cw-card-interactive block p-4 sm:p-5 space-y-2.5 min-h-[44px]"
                aria-label={`Explore charging stations in ${state.name}, ${fmt(state.count)} mapped`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[15px] font-bold text-[#0F172A]">{state.name}</span>
                  <span className="cw-num text-[17px] font-extrabold text-[#1D4ED8]">{fmt(state.count)}</span>
                </span>
                <span className="block h-[6px] rounded-full bg-[#E2E8F0] overflow-hidden" aria-hidden="true">
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: `${Math.max(10, Math.round((state.count / maxStateCount) * 100))}%`,
                      background: "linear-gradient(90deg, #2563EB, #14B8A6)",
                    }}
                  />
                </span>
                <span className="block text-[12px] text-[#64748B]">stations mapped</span>
              </Link>
            ))}
          </div>
          <p className="text-[13px] text-[#64748B]">
            Plus every other state and UT — from Ladakh to Lakshadweep — in the explorer.
          </p>
        </section>

        {/* ───────────────────── Corridors ───────────────────── */}
        <section
          className="relative overflow-hidden rounded-[28px] text-white p-6 sm:p-10"
          style={{
            background:
              "radial-gradient(560px 300px at 100% 0%, rgba(20,184,166,0.4), transparent 60%)," +
              "linear-gradient(150deg, #0A1F44 0%, #06303D 100%)",
          }}
        >
          <div className="relative space-y-5">
            <div className="space-y-2.5 max-w-[740px]">
              <span className="text-[11.5px] font-bold tracking-[0.14em] uppercase text-[#5EEAD4]">
                Highway Corridors Covered
              </span>
              <h2
                className="text-[25px] sm:text-[34px] font-extrabold tracking-[-0.02em] leading-[1.15]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                The runs India actually drives, charger by charger.
              </h2>
              <p className="text-[15px] leading-relaxed text-[#CBD5E1]">
                Seamless corridor planning connecting Bengaluru, Chennai, Hyderabad, Kochi, Mysuru,
                Mangaluru, Thiruvananthapuram, Coimbatore, Madurai, Tirupati, Vijayawada,
                Visakhapatnam &amp; Puducherry across 28+ Indian EV operators.
              </p>
            </div>
            <ul className="flex flex-wrap gap-2 list-none" aria-label="Covered highway corridors">
              {CORRIDORS.map((corridor) => (
                <li
                  key={corridor}
                  className="rounded-full border border-white/25 bg-white/10 backdrop-blur px-3.5 py-1.5 text-[13px] font-semibold text-[#E0F2FE]"
                >
                  {corridor}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ───────────────────── Final CTA ───────────────────── */}
        <section
          className="relative overflow-hidden rounded-[32px] text-center text-white px-5 py-12 sm:px-10 sm:py-16"
          style={{
            background:
              "radial-gradient(520px 280px at 50% -20%, rgba(255,255,255,0.28), transparent 62%)," +
              "linear-gradient(125deg, #1D4ED8 0%, #0284C7 52%, #0D9488 100%)",
          }}
        >
          <div className="relative max-w-[680px] mx-auto space-y-5">
            <span className="inline-flex w-14 h-14 rounded-full bg-white/15 border border-white/30 backdrop-blur items-center justify-center">
              <Zap size={26} aria-hidden="true" />
            </span>
            <h2
              className="text-[30px] sm:text-[44px] font-extrabold tracking-[-0.025em] leading-[1.1]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Your next highway run, charged with confidence.
            </h2>
            <p className="text-[15.5px] sm:text-[16.5px] leading-relaxed text-[#E0F2FE]">
              Join free, save your EV, and let ChargeWise sweat the charging stops — so you can just drive.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 pt-1">
              <Link
                to="/register"
                className="inline-flex items-center justify-center gap-2 min-h-[54px] px-7 rounded-full bg-white text-[#1D4ED8] text-[16px] font-bold shadow-[0_16px_36px_-12px_rgba(2,6,23,0.55)] transition-transform hover:-translate-y-0.5 active:translate-y-0"
                style={{ fontFamily: "var(--font-display)" }}
              >
                <span>Start planning free</span>
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link
                to="/stations"
                className="inline-flex items-center justify-center gap-2 min-h-[54px] px-7 rounded-full border border-white/40 bg-white/10 backdrop-blur text-[16px] font-bold text-white transition-colors hover:bg-white/20"
                style={{ fontFamily: "var(--font-display)" }}
              >
                <Compass size={18} aria-hidden="true" />
                <span>Browse {PAN_INDIA_STATIONS} stations</span>
              </Link>
            </div>
          </div>
        </section>

        {/* Subtle attribution */}
        <footer className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-2 pb-4 text-[12.5px] text-[#94A3B8]">
          <p>ChargeWise · Go farther. Charge smarter.</p>
          <p>
            Built by Sam ·{" "}
            <a
              href="https://github.com/r-samarth/ChargeWise"
              target="_blank"
              rel="noreferrer"
              className="underline decoration-slate-300 underline-offset-2 hover:text-[#1D4ED8]"
            >
              Open source
            </a>
          </p>
        </footer>
      </div>
    </div>
  );
}
