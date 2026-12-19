# AI agent and new engineer guide

This document is a practical orientation for a contributor with no prior conversation context.

## 1. Read in this order

1. `AGENTS.md` — non-negotiable repository rules.
2. `README.md` — product and local commands.
3. `docs/architecture.md` — production topology and data ownership.
4. The feature's actual source files and tests.
5. `docs/api-reference.md`, `docs/database-design.md`, or `docs/data-sources.md` as appropriate.

## 2. Find the code by feature

| Feature | Frontend | Primary backend | Legacy backend |
|---|---|---|---|
| Authentication/session | `frontend/src/context/AuthContext.tsx`, `frontend/src/lib/firebase.ts` | `worker/src/auth.ts` | `backend/app/core/firebase.py` |
| API failover/client | `frontend/src/lib/api.ts` | `worker/src/index.ts` | `backend/app/main.py`, `backend/app/api/v1/` |
| Station search/details | `frontend/src/pages/StationsExplorerPage.tsx`, `StationDetailsPage.tsx` | `worker/src/index.ts` | `backend/app/api/v1/stations.py`, station service/repository |
| Homepage static map | `frontend/src/components/StaticIndiaMap.tsx`, `frontend/public/data/` | No API call for marker data | Not applicable |
| Trip planning | `frontend/src/pages/TripPlannerPage.tsx`, `TripResultsPage.tsx`, `TripRouteMap.tsx` | `worker/src/planner.ts` | `backend/app/algorithms/`, trip service |
| Vehicles | `frontend/src/pages/VehiclesPage.tsx`, `VehicleFormPage.tsx` | `worker/src/index.ts` | `backend/app/api/v1/vehicles.py`, vehicle service |
| Admin | `frontend/src/pages/AdminDashboardPage.tsx` | `worker/src/index.ts` admin dispatcher | `backend/app/api/v1/admin.py` |
| Design tokens | `frontend/src/index.css` | — | — |
| Schema | — | `worker/migrations/` | `backend/migrations/` |

## 3. Critical architectural facts

- The Worker + D1 is the primary production API/data path.
- The FastAPI + PostgreSQL stack is legacy and is only a read fallback through the frontend API client.
- The fallback is GET-only. Writes are intentionally blocked during primary outage.
- D1 and PostgreSQL are independent; do not assume replication or consistent reads.
- Firebase Authentication is the identity provider. Firestore files and emulator config remain, but the Worker stores preferences, notifications, and activity in D1.
- The homepage marker data is a static export in six JSON chunks. Map tiles are external OSM requests.
- Station count, active count, connector count, deduplicated physical sites, and live available chargers are different metrics.

## 4. Safe change recipes

### Add a frontend feature
1. Identify route/page and reusable components.
2. Check existing types and API client.
3. Keep API errors sanitized.
4. Add/update tests.
5. Run `npm test` and `npm run build` in `frontend/`.
6. Update docs and changelog if behaviour/configuration changes.

### Add a Worker endpoint
1. Add input validation and explicit auth/ownership rules.
2. Use bound D1 parameters; do not interpolate user input into SQL.
3. Return consistent JSON and appropriate cache headers.
4. Add Worker tests.
5. Update frontend types/client, API docs, and database docs if relevant.
6. Run `npm run typecheck && npm test` in `worker/`.

### Change the database
1. Add a new numbered migration; never edit a migration already applied remotely.
2. Test against local D1.
3. Check index and D1 query-read cost, including worst-case result sets.
4. Preserve user data and foreign-key relationships.
5. Document migration and rollback/recovery implications.
6. Do not run remote migrations unless specifically authorized and reviewed.

### Refresh static map data
Follow [data sources](data-sources.md#refresh-procedure). Keep chunk schema, total count, active/inactive semantics, sequence numbers, and documentation synchronized.

## 5. Things not to do

- Do not introduce a second write database or send mutations to the legacy API.
- Do not silently make fallback routing look like OSRM road geometry.
- Do not label static station data as live.
- Do not convert unknown availability into available.
- Do not expose provider details in end-user messages.
- Do not commit credentials, local data dumps, or user exports.
- Do not remove legacy services or Firebase/Firestore assets without a reviewed migration and data-retention plan.
- Do not claim tests, deployment, backups, or release publication without checking.

## 6. Completion checklist

- [ ] Source and tests updated.
- [ ] API/schema compatibility reviewed.
- [ ] Relevant tests and builds run; exact outcomes recorded.
- [ ] Documentation and changelog updated.
- [ ] Secrets and user data not added.
- [ ] Migration/deployment/rollback impact explained.
- [ ] Production deployment verified separately from local build.
