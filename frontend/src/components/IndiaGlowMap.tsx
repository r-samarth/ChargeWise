/**
 * Stylised, illustrative outline of India with glowing charging pins.
 * Pure inline SVG (no images, no network) so the hero stays light on
 * mobile and on the free tier. The outline is approximate by design —
 * it is labelled "illustrative" wherever it is rendered.
 */

const PINS: Array<{ city: string; x: number; y: number; r: number }> = [
  { city: "Delhi", x: 168, y: 108, r: 5 },
  { city: "Jaipur", x: 145, y: 128, r: 3.5 },
  { city: "Ahmedabad", x: 112, y: 182, r: 4 },
  { city: "Mumbai", x: 138, y: 222, r: 5 },
  { city: "Hyderabad", x: 192, y: 252, r: 4.5 },
  { city: "Bengaluru", x: 190, y: 322, r: 5 },
  { city: "Chennai", x: 222, y: 318, r: 4.5 },
  { city: "Kochi", x: 176, y: 348, r: 3.5 },
  { city: "Kolkata", x: 286, y: 196, r: 4.5 },
  { city: "Guwahati", x: 322, y: 142, r: 3.5 },
  { city: "Lucknow", x: 205, y: 128, r: 3.5 },
  { city: "Indore", x: 158, y: 196, r: 3 },
];

// Approximate stylised outline (Kashmir → Ladakh → Himalaya → North-East →
// east coast → Kanyakumari → west coast → Kutch → Rajasthan → Punjab).
const INDIA_PATH =
  "M112 42 L132 24 L158 16 L182 30 L196 52 L214 66 L240 74 L268 82 L292 92 " +
  "L318 100 L348 110 L362 126 L350 144 L332 138 L338 160 L328 180 L308 172 " +
  "L296 156 L292 182 L300 204 L282 226 L264 252 L252 282 L240 312 L228 344 " +
  "L214 384 L202 352 L190 322 L178 288 L164 256 L150 230 L136 210 L112 202 " +
  "L84 196 L60 180 L66 160 L88 150 L70 132 L92 118 L84 94 L94 66 Z";

const ROUTES = [
  "M168 108 Q150 170 138 222", // Delhi → Mumbai
  "M138 222 Q170 300 190 322", // Mumbai → Bengaluru
  "M190 322 Q208 322 222 318", // Bengaluru → Chennai
  "M168 108 Q235 140 286 196", // Delhi → Kolkata
  "M286 196 Q305 168 322 142", // Kolkata → Guwahati
  "M192 252 Q196 292 190 322", // Hyderabad → Bengaluru
];

export function IndiaGlowMap({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 400 410"
      className={className}
      role="img"
      aria-label="Illustrative glowing map of India with charging pins in major cities"
      style={{ filter: "drop-shadow(0 0 28px rgba(45, 212, 191, 0.35))" }}
    >
      <defs>
        <linearGradient id="cw-india-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.55" />
          <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#14B8A6" stopOpacity="0.5" />
        </linearGradient>
        <linearGradient id="cw-india-stroke" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#2DD4BF" />
        </linearGradient>
        <radialGradient id="cw-pin-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#5EEAD4" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* soft halo copy of the outline */}
      <path d={INDIA_PATH} fill="none" stroke="#2DD4BF" strokeOpacity="0.28" strokeWidth="9" strokeLinejoin="round" />
      <path
        d={INDIA_PATH}
        fill="url(#cw-india-fill)"
        stroke="url(#cw-india-stroke)"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />

      {/* corridor arcs */}
      {ROUTES.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="#BAE6FD"
          strokeOpacity="0.55"
          strokeWidth="1.6"
          strokeDasharray="2 6"
          strokeLinecap="round"
        />
      ))}

      {/* charging pins: halo + ring + core */}
      {PINS.map((pin) => (
        <g key={pin.city}>
          <circle cx={pin.x} cy={pin.y} r={pin.r * 4.2} fill="url(#cw-pin-glow)" />
          <circle cx={pin.x} cy={pin.y} r={pin.r + 2.6} fill="none" stroke="#99F6E4" strokeOpacity="0.8" strokeWidth="1.2" />
          <circle cx={pin.x} cy={pin.y} r={pin.r} fill="#ECFEFF" stroke="#0D9488" strokeWidth="1.6" />
          <title>{pin.city}</title>
        </g>
      ))}
    </svg>
  );
}
