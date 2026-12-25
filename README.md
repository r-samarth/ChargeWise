# ChargeWise

**Pan-India EV charging discovery, trust-aware station data, and deterministic EV trip planning.**

[![Production](https://img.shields.io/badge/production-live-16a34a)](https://chargewise.samarth-r.dev)
[![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite-2563eb)](frontend/)
[![API](https://img.shields.io/badge/API-Cloudflare%20Workers-f38020)](worker/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

- **Production:** https://chargewise.samarth-r.dev
- **Repository:** https://github.com/r-samarth/ChargeWise
- **API base:** `https://chargewise-api.samarthr.workers.dev/api/v1`
- **Primary region of product data:** India
- **Current repository package version:** `1.0.0` (frontend and Worker package metadata)
- **Current release status:** the repository has a changelog entry for 1.0.0; verify the GitHub Releases page for a published/tagged release.

ChargeWise helps EV drivers discover charging locations, inspect station and connector information, register their vehicles, and plan journeys with charging stops. The system is designed around **data provenance and honest uncertainty**: it must not present unknown live availability, pricing, opening hours, or ratings as confirmed facts.

> **Data integrity rule:** a station being listed or active in our database does not prove that a charger is currently operational or available. “Active listing”, “verified”, “operational”, and “live available” are distinct states.

## Who this is for and why it matters

India's EV charging data is fragmented across operators and often stale: wrong pins, dead chargers listed as working, no single open source of truth. ChargePakka (this repository, ChargeWise) is an open-source attempt to build that layer in public — a trust-aware station dataset plus a trip planner designed around honest data rather than inflated counts.

- **EV drivers in India** use the live app to discover chargers and plan journeys with charging stops.
- **Developers and researchers** can reuse the open codebase and data-curation approach for EV infrastructure tooling.
- In December 2026 every listed station record was individually web-verified; unverifiable records were removed from the claimed dataset, leaving **14,159 cleaned records with a 5,877-record trusted core** across 36 states/UTs. Listed records are never presented as proven working chargers.

## Maintainer

Primary maintainer: [Samarth R](https://github.com/r-samarth) — product, system design and data curation. Issues and pull requests are welcome; please read the documentation index and `AGENTS.md` before contributing.

## Product capabilities

- Public charging-station discovery, filtering, station details, operator information, and nearby amenity lookup.
- Firebase Authentication for account registration, sign-in, Google sign-in, email verification, and password reset.
- Authenticated user profiles, EV/vehicle profiles, saved journeys, trip history, and notifications.
- EV trip planning using vehicle energy assumptions, connector compatibility, route geometry, elevation inputs when available, and charging-stop selection.
- Admin workflows for station/operator curation, verification, imports, duplicate review, data quality, and audit history.
- Pan-India interactive station preview backed by a versioned static snapshot. The cleaned claimed dataset is **14,159 records (5,877 trusted core)** after station-by-station web verification in December 2026. This is a data snapshot, not a live availability feed.

## Architecture at a glance

```mermaid
flowchart TD
  Browser["Browser: React 19 + Vite"] --> Auth["Firebase Authentication"]
  Browser --> API["Cloudflare Worker: /api/v1"]
  API --> D1[("Cloudflare D1: primary application database")]
  API --> OSRM["OSRM public routing service"]
  API --> Elevation["Open-Meteo elevation API"]
  Browser --> Tiles["OpenStreetMap raster tiles"]
  Browser -. "GET-only failover when primary circuit is open" .-> Legacy["Legacy FastAPI service on Render"]
  Legacy --> PG[("PostgreSQL 16 / PostGIS")]
```

**Production request path:** Vercel serves the frontend. The frontend calls the Cloudflare Worker as the primary API. The Worker reads/writes Cloudflare D1 and verifies Firebase ID tokens using Google's Secure Token JWKS. OSRM and Open-Meteo are external best-effort integrations.

**Legacy fallback path:** the frontend may send eligible **GET requests only** to the legacy FastAPI/Render API after primary failure. Writes are deliberately blocked while the primary circuit is open; they are not replayed to the fallback. D1 and PostgreSQL are separate databases and are **not continuously replicated**. A fallback read can therefore be stale or differ from primary data. Do not describe this as transparent database failover or zero-data-loss replication.

Detailed diagrams, contracts, operations, and limitations are in [docs/](docs/README.md).

## Repository map

| Path | Responsibility |
|---|---|
| `frontend/` | React SPA, routes, UI, Firebase client, API client, Leaflet maps, static station snapshot |
| `worker/` | Production TypeScript API, auth-token verification, D1 queries, trip planner, migrations, tests |
| `backend/` | Legacy FastAPI API and PostgreSQL/PostGIS implementation; fallback/maintenance path |
| `docs/` | Architecture, API, database, data provenance, deployment, operations, agent guidance |
| `data/raw/` | Source datasets retained for research and reproducibility |
| `data/processed/` | Cleaned analytical datasets; not the live application database |
| `notebooks/` | Data collection, cleaning, EDA, visualization, statistical analysis, and ML notebooks |
| `tests/firestore/` | Firebase/Firestore rules emulator tests for retained Firebase configuration |
| `firebase.json`, `firestore.rules` | Firebase emulator and security-rule configuration |
| `render.yaml`, `Dockerfile`, `docker-compose.yml` | Legacy API/Postgres deployment and local database configuration |

## Quick start: frontend + Worker

### Prerequisites

- Node.js compatible with the lockfiles (use a current Node.js LTS release).
- npm.
- Wrangler 4 (installed through the Worker package).
- A Cloudflare account and D1 database for remote development/deployment.
- A Firebase project for real authentication. Local demo/emulator settings can be used for UI work.

### Frontend

```bash
cd frontend
npm ci
cp .env.example .env.local
npm run dev
```

Vite normally serves the app at http://localhost:5173. Configure the Firebase public web-app values and the API URL in `.env.local`. Values prefixed with `VITE_` are bundled into browser code and must never contain service-account credentials or other secrets.

### Worker and local D1

```bash
cd worker
npm ci
npm run db:migrate:local
npm run dev
```

The local Worker is normally available at http://localhost:8787. Wrangler local D1 is separate from production D1. Do not run remote migrations or seed/import commands against production unless the change has been reviewed and the intended database has been positively identified.

The `worker/package.json` includes a `db:seed:local` script referring to `seed/seed.sql`; the current repository tree does not contain that file. Treat that script as unavailable until the seed path is repaired. The checked-in `worker/scripts/generate_seed.py` generates/maintains the station-region snapshot source; inspect it before using it.

### Legacy FastAPI/PostgreSQL (optional)

The legacy stack is not required for the primary production path. See [Legacy backend setup](docs/deployment.md#legacy-fastapi--postgresql-stack) before running it. It has a separate database and is not automatically synchronized with D1.

## Commands and checks

```bash
# Frontend
cd frontend
npm ci
npm test
npm run build

# Worker
cd worker
npm ci
npm run typecheck
npm test

# Legacy backend
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pytest -v

# Firestore rules tests (requires Firebase CLI/emulator)
firebase emulators:exec --only firestore "npm --prefix tests/firestore test"
```

Run checks relevant to the files changed. A successful build is not a substitute for API integration, browser, accessibility, or production failover testing.

## Configuration and secrets

- Frontend: `frontend/.env.example`
- Legacy API: `backend/.env.example`
- Worker: `worker/wrangler.jsonc` plus Cloudflare Worker secrets/variables.
- Never commit `.env`, service-account JSON, private keys, access tokens, database URLs with passwords, or production exports containing user data.
- Firebase web configuration is public client configuration; Firebase Admin/service-account credentials are secret.
- Keep local data, test data, and production data separate.

See [deployment and environment configuration](docs/deployment.md).

## Data and map caveats

The homepage map loads six static JSON files under `frontend/public/data/`. It does not call the live station API to populate its markers. The map uses OpenStreetMap raster tiles, so map imagery still requires network access. Its station records were exported from the legacy PostgreSQL database on 19 Dec 2026 and should be refreshed deliberately when station data changes.

Each marker number is a display sequence number in that snapshot, not the station's canonical UUID. A marker popup links to the canonical station detail route using the station UUID. Inactive database records are included but displayed distinctly. The snapshot is not a live availability feed and can become stale.

## Engineering principles

1. **Trust over appearance:** do not fabricate station attributes or imply live charger availability.
2. **One write authority:** D1 is primary in production. Do not send writes to the legacy fallback.
3. **Explicit degraded states:** report fallback, stale data, estimates, and unavailable integrations accurately.
4. **Safe schema evolution:** add forward migrations; never edit an already-applied migration to change production schema.
5. **No secrets in Git:** use local env files and hosting-provider secret stores.
6. **Small, reviewable changes:** preserve unrelated product behaviour and document operational consequences.
7. **Tests follow changes:** run the Worker/frontend checks for changed surfaces and record anything not tested.

## Documentation

Start with [the documentation index](docs/README.md). For AI coding agents and new engineers, read [AGENTS.md](AGENTS.md) and [the AI agent guide](docs/ai-agent-guide.md) before editing.

## Release history

See [CHANGELOG.md](CHANGELOG.md) and [GitHub Releases](https://github.com/r-samarth/ChargeWise/releases).

## Licensing

This project is licensed under the [MIT License](LICENSE). Individual upstream datasets and map tiles retain their own terms; see [data sources and licensing](docs/data-sources.md).
