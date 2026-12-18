# Deployment & Production Operations Guide — ChargeWise


## 0. Cloudflare FREE-plan backend (current)

The complete backend runs on **Cloudflare Workers Free + D1** — no paid
Cloudflare features, no Containers. The FastAPI/Postgres/Render stack remains
in the repo as fallback until cutover is verified (see checklist below).

**Free-tier ceilings (official Cloudflare docs, Dec 2026):**

| Resource | Free limit | ChargeWise headroom |
|---|---|---|
| Workers requests | 100,000/day | ~3,300 API calls/hour sustained |
| Workers CPU | 10 ms/request | Worker bundle ~107 KiB; public reads are indexed SQL + JSON. Trip planning is the heaviest endpoint (OSRM/elevation waits don't count as CPU) |
| Workers memory / size | 128 MB / 64 MiB | Bundle is ~0.1 MiB |
| Subrequests | 50/request | Planner uses <=3 external fetches; D1 queries are batched |
| D1 rows read | 5,000,000/day | Station list page = ~50 rows; full planner scan ~700 rows |
| D1 rows written | 100,000/day | Writes are user/admin actions only; seed is one-off idempotent |
| D1 storage | 5 GB total (500 MB/db) | Seeded DB is a few MB |
| KV (unused) | 100k reads/day, 1 GB | Not needed; D1 + Cache API headroom is enough |

If a limit is ever hit, requests fail until midnight UTC — there is **no
surprise billing on the free plan**. Upgrade path (only if Sam chooses):
Workers Paid lifts CPU/request caps; the same Worker+D1 code runs unchanged.

**CI/CD (`.github/workflows/ci-cd.yml`):** every PR/push runs Worker
typecheck + unit tests + local D1 migrate/seed smoke test + wrangler dry-run
and frontend tests/build. Every push to `main` additionally: ensures the D1
database exists, applies migrations, re-seeds reference data (idempotent),
deploys the Worker, and smoke-tests `/health`.

**One-time setup (Sam):**
1. GitHub repo Settings → Secrets and variables → Actions:
   - Secrets: `CLOUDFLARE_API_TOKEN` (Cloudflare dashboard → My Profile →
     API Tokens → "Edit Cloudflare Workers" template),
     `CLOUDFLARE_ACCOUNT_ID`.
   - Variable: `FIREBASE_PROJECT_ID` = the real Firebase project id
     (same value as Vercel's `VITE_FIREBASE_PROJECT_ID`).
   - Optional secret `FIREBASE_SERVICE_ACCOUNT_JSON` — only enables deleting
     the Firebase Auth user on account deletion; everything else is keyless.
2. Merge the PR to `main`. First deploy creates D1 `chargewise`, seeds
   298 stations / 28 operators / 51 catalog / 37 amenities, and publishes
   `https://chargewise-api.samarthr.workers.dev`.
3. Verify `/health`, station list, sign-in, vehicle + trip plan on the
   workers.dev URL.
4. Cutover: set Vercel `VITE_API_BASE_URL` to
   `https://chargewise-api.samarthr.workers.dev/api/v1`, redeploy
   frontend, then update the fallback in `frontend/src/lib/api.ts`.
5. Observe, then retire the Render web service. **Data note:** reference
   data is re-seeded into D1; existing Postgres users/vehicles/trips and
   Firestore preferences/notifications are NOT auto-migrated — export/import
   them before retiring Render/Postgres if they matter, and check the free
   Render Postgres expiry before deleting anything.

**Local dev:** `cd worker && npm install && npm run db:migrate:local &&
npm run db:seed:local && npm run dev`.

---

## 1. Recommended Production Topology

| Component | Hosting Provider | Persistent Data / Responsibility |
|---|---|---|
| **Frontend (React + Vite)** | **Vercel** | Static SPA edge distribution + SPA fallback rewrite (`frontend/vercel.json`) |
| **Backend API (TypeScript Worker)** | **Cloudflare Workers FREE plan** (`worker/`) | REST API + trip engine; Firebase ID tokens verified via Google JWKS (no Admin SDK) |
| **Primary DB** | **Cloudflare D1 (SQLite, free tier)** | Stations, connectors, operators, vehicles, trips, amenities, preferences, notifications, activity, audit logs. PostGIS `ST_DWithin` replaced by bbox prefilter + haversine |
| **Identity** | **Firebase Authentication** | Auth sessions + custom claims only. Preferences/notifications/activity moved to D1 (API still returns `firestoreAvailable: true` for frontend compatibility) |

*Never use ephemeral container storage for PostgreSQL data.*

---

## 2. Firebase Production Checklist

1. Create a production Firebase project (e.g., `chargewise-karnataka`) in **Firebase Console**.
2. Enable **Email/Password** and **Google** providers under **Authentication → Sign-in method**.
3. Add your Vercel domain to **Authentication → Settings → Authorized domains**.
4. Create **Cloud Firestore** in Native mode in **`asia-south1` (Mumbai)**.
5. Deploy rules & indexes from the repo root:
   ```bash
   firebase login
   firebase use <prod-project-id>
   firebase deploy --only firestore:rules,firestore:indexes
   ```
6. Generate a Service Account key for the backend, store it ONLY in Render's secret environment variable `FIREBASE_SERVICE_ACCOUNT_JSON` (never commit to Git), and set `FIREBASE_CHECK_REVOKED=true`.
7. Promote initial admin UID:
   ```bash
   python scripts/set_admin_claim.py --uid <firebase_uid>
   ```

---

## 3. PostgreSQL + PostGIS Deployment

1. Provision PostgreSQL 16 with PostGIS enabled.
2. Set `DATABASE_URL` in Render (`postgresql+psycopg://user:pass@host:5432/dbname?sslmode=require`).
3. Run migrations and initial seed:
   ```bash
   alembic upgrade head
   python scripts/seed.py
   ```
4. Configure automated daily logical backups (`pg_dump` or managed provider snapshots).

---

## 4. Environment Variables

### Backend (Render)
- `APP_ENV=production`
- `PORT=8001`
- `CORS_ORIGINS=https://your-vercel-domain.vercel.app`
- `DATABASE_URL=postgresql+psycopg://...`
- `FIREBASE_PROJECT_ID=your-project-id`
- `FIREBASE_SERVICE_ACCOUNT_JSON={...}`
- `FIREBASE_CHECK_REVOKED=true`
- *(Do NOT set `FIREBASE_AUTH_EMULATOR_HOST` or `FIRESTORE_EMULATOR_HOST` in production!)*

### Frontend (Vercel)
- `VITE_API_BASE_URL=https://your-backend.onrender.com/api/v1`
- `VITE_FIREBASE_API_KEY=...`
- `VITE_FIREBASE_AUTH_DOMAIN=...`
- `VITE_FIREBASE_PROJECT_ID=...`
- `VITE_FIREBASE_STORAGE_BUCKET=...`
- `VITE_FIREBASE_MESSAGING_SENDER_ID=...`
- `VITE_FIREBASE_APP_ID=...`
- `VITE_USE_FIREBASE_EMULATORS=false`

---

## 5. Verification & Cost Considerations

- **Health probe:** Configure Render health check path to `/health` (verifies PostgreSQL + PostGIS + Firestore client readiness).
- **Firebase Free Quotas (Spark/Blaze):** 50,000 MAUs free (Email/Google); 50,000 Firestore reads/day & 20,000 writes/day free. Set Google Cloud billing budget alerts on Blaze.
- **OSRM Public Demo Limit:** Public `router.project-osrm.org` is best-effort. For high traffic, self-host an `osrm-backend` Karnataka extract container alongside Render/VPS.
