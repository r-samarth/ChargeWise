import { INDIA_STATES } from "../constants/indiaStates";

const STATE_STATION_COUNTS: Record<string, number> = {
  "Andaman and Nicobar Islands": 4,
  "Andhra Pradesh": 848,
  "Arunachal Pradesh": 42,
  Assam: 353,
  Bihar: 529,
  Chandigarh: 14,
  Chhattisgarh: 346,
  "Dadra and Nagar Haveli and Daman and Diu": 8,
  Delhi: 1710,
  Goa: 155,
  Gujarat: 1213,
  Haryana: 950,
  "Himachal Pradesh": 132,
  "Jammu and Kashmir": 179,
  Jharkhand: 349,
  Karnataka: 4223,
  Kerala: 1476,
  Ladakh: 1,
  Lakshadweep: 1,
  "Madhya Pradesh": 1161,
  Maharashtra: 4065,
  Manipur: 57,
  Meghalaya: 55,
  Mizoram: 13,
  Nagaland: 39,
  Odisha: 604,
  Puducherry: 21,
  Punjab: 694,
  Rajasthan: 1538,
  Sikkim: 12,
  "Tamil Nadu": 1899,
  Telangana: 1069,
  Tripura: 55,
  "Uttar Pradesh": 2344,
  Uttarakhand: 221,
  "West Bengal": 909,
};

const TOTAL_STATIONS = 27_289;

function project(latitude: number, longitude: number): [number, number] {
  return [36 + (longitude - 68) * 10.9, 30 + (37 - latitude) * 10.2];
}

export function StaticIndiaMap() {
  const points = INDIA_STATES.map((state) => {
    const [x, y] = project(state.center[0], state.center[1]);
    return { name: state.name, count: STATE_STATION_COUNTS[state.name] ?? 0, x, y };
  });

  return (
    <div className="overflow-hidden rounded-[16px] border border-slate-700/80 bg-[#0B1728] text-white">
      <div className="relative px-4 pb-3 pt-4 sm:px-5">
        <div className="pointer-events-none absolute inset-0 opacity-70" aria-hidden="true"
          style={{ background: "radial-gradient(circle at 52% 38%, rgba(37,99,235,.22), transparent 55%)" }} />
        <div className="relative flex items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">India charging network</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl">{TOTAL_STATIONS.toLocaleString("en-IN")}</p>
            <p className="text-xs text-slate-400">listed charging locations</p>
          </div>
          <div className="rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-right">
            <p className="text-lg font-semibold tabular-nums text-blue-300">36</p>
            <p className="text-[10px] uppercase tracking-wider text-slate-400">States & UTs</p>
          </div>
        </div>
        <svg
          viewBox="0 0 360 400"
          role="img"
          aria-labelledby="india-preview-title india-preview-desc"
          className="relative mx-auto mt-2 block h-[280px] w-full max-w-[360px] sm:h-[330px]"
        >
          <title id="india-preview-title">Static overview of ChargeWise station coverage across India</title>
          <desc id="india-preview-desc">A non-interactive illustration with state-level station counts. It does not request live station data.</desc>
          <defs>
            <linearGradient id="cw-india-land" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1E3A5F" />
              <stop offset="100%" stopColor="#10243B" />
            </linearGradient>
            <radialGradient id="cw-india-glow">
              <stop offset="0%" stopColor="#60A5FA" stopOpacity=".9" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity=".08" />
            </radialGradient>
          </defs>
          <path
            d="M73 54 L104 40 131 49 151 39 179 51 199 42 220 58 239 53 253 70 272 77 282 96 301 102 296 121 309 133 299 150 305 165 290 176 283 198 269 209 258 236 242 250 232 276 216 294 208 318 193 337 178 327 166 305 154 289 141 271 127 257 117 236 101 223 91 204 76 190 66 168 53 151 58 129 48 111 58 91 Z"
            fill="url(#cw-india-land)" stroke="#47719A" strokeWidth="1.6" strokeLinejoin="round"
          />
          <path d="M282 112 L302 104 319 112 330 128 322 145 306 150 295 139 Z" fill="#173553" stroke="#47719A" strokeWidth="1.2" />
          <path d="M319 151 L337 157 343 174 333 187 318 180 Z" fill="#173553" stroke="#47719A" strokeWidth="1.2" />
          <path d="M137 283 L144 300 151 315 147 330 139 316 132 299 Z" fill="#173553" stroke="#47719A" strokeWidth="1.2" />
          <path d="M155 333 L160 344 157 356 152 345 Z" fill="#173553" stroke="#47719A" strokeWidth="1" />
          {points.map((point) => (
            <g key={point.name}>
              <circle cx={point.x} cy={point.y} r={point.count >= 1000 ? 7 : point.count >= 300 ? 5 : 3.5} fill="url(#cw-india-glow)" />
              <circle cx={point.x} cy={point.y} r={point.count >= 1000 ? 3.2 : 2.2} fill="#93C5FD" stroke="#DBEAFE" strokeWidth=".8" />
              <title>{point.name}: {point.count.toLocaleString("en-IN")} listed locations</title>
            </g>
          ))}
          <g fill="#CBD5E1" fontSize="8" fontFamily="Inter, sans-serif">
            <text x="82" y="104">NORTH</text>
            <text x="112" y="205">CENTRAL</text>
            <text x="101" y="282">SOUTH</text>
            <text x="282" y="91">NORTH EAST</text>
          </g>
        </svg>
      </div>
      <div className="border-t border-slate-700/80 bg-slate-900/80 px-4 py-3 sm:px-5">
        <div className="grid grid-cols-3 gap-2 text-center">
          <div><p className="text-xs font-semibold tabular-nums text-slate-200">4,223</p><p className="text-[10px] text-slate-500">Karnataka</p></div>
          <div><p className="text-xs font-semibold tabular-nums text-slate-200">4,065</p><p className="text-[10px] text-slate-500">Maharashtra</p></div>
          <div><p className="text-xs font-semibold tabular-nums text-slate-200">2,344</p><p className="text-[10px] text-slate-500">Uttar Pradesh</p></div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-700/60 pt-3">
          <p className="text-[10px] leading-relaxed text-slate-400">State-level distribution · static snapshot · not live charger availability</p>
          <span className="shrink-0 text-[10px] font-medium text-blue-300">No live data request</span>
        </div>
      </div>
    </div>
  );
}
