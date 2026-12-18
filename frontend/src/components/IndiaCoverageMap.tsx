/**
 * Instant static coverage overview: correct simplified India outline
 * (Natural Earth 110m geometry, projected) with aggregated state bubbles.
 * No network, no per-station fetching — totals are baked-in aggregates;
 * live browsing stays paginated in the explorer.
 */
const INDIA_PATH = "M364 97 L365 101 L361 104 L362 111 L353 109 L337 117 L337 124 L331 135 L330 141 L325 151 L315 148 L315 161 L312 165 L313 170 L307 173 L301 153 L297 153 L295 161 L289 155 L292 148 L298 147 L303 137 L296 135 L285 135 L274 133 L272 125 L267 124 L257 119 L253 127 L261 134 L254 138 L251 143 L259 146 L257 153 L261 163 L263 173 L261 177 L253 177 L238 179 L238 189 L232 196 L214 204 L201 218 L191 226 L179 234 L179 240 L173 243 L162 247 L156 248 L153 257 L155 273 L156 283 L151 295 L151 315 L144 316 L139 325 L143 329 L131 333 L127 341 L122 344 L111 333 L105 316 L101 304 L96 298 L90 286 L87 271 L85 263 L74 247 L69 223 L65 207 L65 193 L63 181 L45 188 L36 187 L20 172 L26 168 L23 163 L8 153 L16 144 L43 144 L41 134 L34 128 L33 118 L25 113 L38 100 L52 101 L65 88 L73 76 L84 64 L84 55 L95 48 L85 42 L81 34 L76 23 L82 18 L101 21 L114 19 L126 9 L139 23 L138 33 L143 39 L142 45 L134 44 L137 57 L149 65 L166 73 L158 79 L154 90 L165 95 L177 101 L193 108 L210 109 L217 116 L226 117 L241 120 L251 119 L252 115 L251 107 L252 102 L259 99 L260 109 L260 111 L271 116 L279 114 L289 115 L299 114 L300 107 L295 103 L305 101 L316 92 L330 84 L340 87 L349 82 L355 90 L351 95 L364 97 Z";
// Verified aggregate counts (live D1, Dec 2026) at approximate state centres.
const BUBBLES = [
  { state: "Karnataka", count: 6153, x: 110, y: 265 },
  { state: "Maharashtra", count: 4208, x: 110, y: 204 },
  { state: "Uttar Pradesh", count: 2336, x: 163, y: 115 },
  { state: "Delhi", count: 2045, x: 118, y: 93 },
  { state: "Tamil Nadu", count: 1869, x: 135, y: 306 },
  { state: "Rajasthan", count: 1514, x: 73, y: 118 },
  { state: "Kerala", count: 1483, x: 104, y: 320 },
  { state: "Gujarat", count: 1214, x: 52, y: 170 },
  { state: "Madhya Pradesh", count: 1152, x: 134, y: 155 },
  { state: "West Bengal", count: 916, x: 254, y: 143 },
];
export function IndiaCoverageMap() {
  return (
    <svg viewBox="0 0 380 360" className="w-full h-auto" role="img" aria-label="Map of India showing charging station counts by top states: Karnataka 6153, Maharashtra 4208, Uttar Pradesh 2336, Delhi 2045">
      <defs>
        <linearGradient id="cw-cov-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#DBEAFE" /><stop offset="100%" stopColor="#CCFBF1" />
        </linearGradient>
      </defs>
      <path d={INDIA_PATH} fill="url(#cw-cov-fill)" stroke="#2563EB" strokeWidth="1.6" strokeLinejoin="round" />
      {BUBBLES.map((b) => {
        const r = 7 + Math.sqrt(b.count) / 3.2;
        return (
          <g key={b.state}>
            <circle cx={b.x} cy={b.y} r={r} fill="#0D9488" fillOpacity="0.28" stroke="#0F766E" strokeWidth="1.2" />
            <circle cx={b.x} cy={b.y} r="2.4" fill="#0F766E" />
            <text x={b.x} y={b.y - r - 3} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#0F172A">{b.count.toLocaleString("en-IN")}</text>
          </g>
        );
      })}
    </svg>
  );
}
