# ChargeWise system architecture

**Status:** Current production architecture (reviewed against repository configuration on 19 Dec 2026).  
**Scope:** Pan-India EV charging discovery and deterministic trip planning.

## 1. System context

```mermaid
flowchart TD
  User["Driver / Admin"] --> Web["React 19 SPA on Vercel"]
  Web --> Firebase["Firebase Authentication"]
  Web --> Worker["Cloudflare Worker API"]
  Worker --> D1[("Cloudflare D1")]
  Worker --> OSRM["OSRM routing"]
  Worker --> Meteo["Open-Meteo elevation"]
  Web --> OSM["OpenStreetMap tile service"]
  Web -. "eligible GET failover only" .-> FastAPI["Legacy FastAPI on Render"]
  FastAPI --> PG[("Legacy PostgreSQL/PostGIS")]
```

The frontend is a browser SPA. Firebase issues identity tokens; the frontend sends a bearer token to protected API endpoints. The Worker verifies token signature and claims against Google's Secure Token JWKS, then reads/writes D1.

## 2. Production components

| Component | Technology | Responsibility | Source location |
|---|---|---|---|
| Web client | React 19, TypeScript, Vite 6, React Router 7 | Landing, station explorer/details, auth, vehicles, trip planning/history, profile, notifications, admin UI | `frontend/` |
| Client state/data | TanStack Query, Zustand, React Hook Form, Zod | API cache, trip draft state, form state and validation | `frontend/src/` |
| Maps | Leaflet + React Leaflet | Interactive station/route maps; static homepage station snapshot | `frontend/src/components/` |
| Primary API | Cloudflare Workers, TypeScript | REST API, auth verification, station/operator queries, trip planner, admin workflows | `worker/src/` |
| Primary database | Cloudflare D1 / SQLite | Application records and user data | `worker/migrations/` |
| Identity | Firebase Authentication | Sign-up, sign-in, Google sign-in, email verification, password reset, ID tokens | `frontend/src/lib/firebase.ts`, `worker/src/auth.ts` |
| Route geometry | OSRM public demo by default | Road route geometry and duration where available | `worker/src/planner.ts` |
| Elevation | Open-Meteo | Optional elevation samples for energy adjustment | `worker/src/planner.ts` |
| Legacy API | FastAPI + SQLAlchemy + PostgreSQL/PostGIS | Older API implementation and optional GET fallback | `backend/` |
| Legacy host | Render | Hosts legacy API and PostgreSQL configuration | `render.yaml` |

## 3. Data ownership and consistency

### Primary production data

D1 is the production API's primary application store. The Worker migration files define its schema. D1 owns station and connector records, operators, amenities, EV catalogue, user profiles, vehicles, trips/stops, preferences, notifications, activity, and audit/admin data as represented in the current migrations and Worker implementation.

Firebase Authentication is the identity provider; passwords are not stored in D1 or PostgreSQL.

### Legacy store and failover

The FastAPI service uses a separate PostgreSQL/PostGIS database. It is not a synchronous replica of D1. The frontend API client can fail over eligible GET requests to the legacy API after a primary failure. Mutations are blocked while the primary circuit is open. This avoids writing to two divergent databases, but it does not guarantee that fallback reads are current or identical to primary reads.

Never call this topology multi-primary, active-active, or zero-data-loss failover. Do not delete the legacy database or remove the fallback without checking user-owned data and confirming the migration/cutover plan.

### Firestore

Firebase Auth is actively used by the browser and Worker. Firestore rules, indexes, emulator configuration, and the Firebase client export remain in the repository for compatibility/legacy paths. The current Worker stores preferences, notifications, and activity in D1. Do not describe Firestore as the current source of truth for those records without confirming an active code path.

## 4. Request lifecycle

1. The browser loads the SPA from Vercel.
2. Firebase Auth maintains the user's session and provides an ID token when signed in.
3. The frontend API client calls the Worker API base with the bearer token when available.
4. The Worker applies CORS and a per-isolate request limiter, parses/validates input, and verifies identity for protected routes.
5. The Worker performs prepared D1 queries/batches.
6. Trip planning may call OSRM and Open-Meteo. If route geometry is unavailable, the planner can return a clearly labelled deterministic corridor estimate.
7. The Worker returns JSON with explicit estimated/fallback/unknown semantics where applicable.
8. For eligible GET calls, frontend may try the legacy API if the primary circuit is open. Writes are not sent to the legacy service.

## 5. Trip planning model

Trip planning is deterministic, not a black-box ML recommendation. The Worker planner:
- accepts origin/destination coordinates and vehicle/SOC/route preferences;
- obtains road geometry from OSRM when available;
- falls back to a straight-line-derived corridor approximation when routing fails;
- samples elevation from Open-Meteo when available;
- estimates energy use from vehicle inputs and route/elevation assumptions;
- evaluates connector compatibility and station reachability;
- selects charging stops under configured constraints and returns route, stop, SOC and assumption/limitation details.

A corridor fallback is an estimate, not turn-by-turn road routing. A station's presence in the candidate set is not proof of live availability.

## 6. Frontend map data

The homepage preview reads six static JSON files from `frontend/public/data/india-stations-01.json` through `india-stations-06.json`. The files represent a database export of 29,684 station records (27,291 active, 2,393 inactive) as of 19 Dec 2026. The map filters points to the visible viewport and displays clusters at broad zoom levels and individual numbered markers when zoomed in.

The marker number is a snapshot display sequence; the station UUID is the canonical identifier used by detail routes. OpenStreetMap raster tiles are external network resources. The station marker dataset itself is static and does not depend on API availability.

## 7. Security boundaries

- Firebase ID tokens are verified in the Worker; protected routes require a valid bearer token.
- Admin routes require admin claims and the Worker-side user/role check.
- User-owned vehicles, trips, preferences, notifications, and activity must be scoped to the authenticated user.
- D1 statements use bound parameters for user-controlled values.
- Secrets belong in hosting secret stores, never in VITE variables or source control.
- Keep internal provider details out of customer-facing errors.

## 8. Design and trust principles

- Station data must retain provenance and verification status.
- Unknown live status must remain unknown; do not infer it from `is_active`.
- Mark estimates and fallback routing as such.
- Keep UI accessible, keyboard-operable, and responsive.
- See [data sources](data-sources.md), [API reference](api-reference.md), and [operations runbook](operations-runbook.md).
