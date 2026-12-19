# Changelog

Notable user-facing and engineering changes are recorded here. Dates use ISO 8601 calendar dates. This file is maintained manually; package versions and GitHub Releases are tracked separately.

## [1.0.0] — 2026-12-19

Initial documented production baseline.

### Product
- Pan-India EV charging discovery, station detail, operator and nearby amenity experiences.
- Firebase Authentication-backed account flows and protected user features.
- Vehicle profiles, trip planning, saved journeys, trip history, notifications, and admin workflows.
- Deterministic trip planning with route/elevation integrations and explicit fallback/assumption reporting.

### Platform
- React 19 + Vite + TypeScript frontend deployed through Vercel.
- Cloudflare Worker + D1 as the primary production API and application database.
- Firebase Authentication for identity and ID-token verification in the Worker.
- Legacy FastAPI + PostgreSQL/PostGIS implementation retained as an optional GET-only fallback path.
- Frontend API client blocks writes while primary failover circuit is open.

### Branding and map
- ChargeWise logo lockup, favicon, browser theme colour, and brand assets updated.
- Homepage map uses a static six-file station snapshot: 29,684 records (27,291 active, 2,393 inactive) exported 19 Dec 2026.
- Interactive Leaflet pan/zoom, clustered station counts, and individual station markers at detailed zoom.

### Engineering documentation
- Added architecture, data ownership, API, AI-agent, deployment, operations, release, contribution, and security guidance.
- Clarified that legacy PostgreSQL and primary D1 are separate stores without automatic replication.

### Verification note
This changelog entry describes the repository baseline. It does not by itself prove that a Git tag or GitHub Release was published, or that every feature was exhaustively tested in production.
