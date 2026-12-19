# Deployment and environment guide

## 1. Current production topology

| Surface | Host | Configuration |
|---|---|---|
| Frontend SPA | Vercel | Project connected to GitHub; production domain `chargewise.samarth-r.dev`; SPA rewrite in `frontend/vercel.json` |
| Primary API | Cloudflare Workers | Worker name `chargewise-api`; entry `worker/src/index.ts`; production URL `https://chargewise-api.samarthr.workers.dev` |
| Primary database | Cloudflare D1 | Binding `DB`, database name `chargewise`, migrations in `worker/migrations/` |
| Authentication | Firebase Authentication | Project ID configured in Worker and frontend public config |
| External routing | OSRM | Public demo URL default in `worker/wrangler.jsonc`; best effort |
| Elevation | Open-Meteo | Best-effort elevation sampling |
| Legacy API | Render | FastAPI container from root `Dockerfile`; PostgreSQL defined in `render.yaml` |

The frontend calls Cloudflare as primary. The legacy Render API is an optional GET fallback only. D1 and PostgreSQL are separate databases. There is no automatic replication. Writes are blocked during primary outage.

## 2. Deploy frontend

The Vercel project is connected to this GitHub repository. Production build configuration is:
- Root directory: `frontend`
- Install: `npm install` / lockfile-aware platform install
- Build: `npm run build` (`tsc -b && vite build`)
- Output: `dist`
- SPA rewrite: `frontend/vercel.json`

Pushes to the configured production branch can trigger Vercel deployment. Verify the deployment's source commit, build status, and custom-domain alias in Vercel. Do not assume a successful Git push means production is ready.

## 3. Deploy Worker

Worker configuration lives in `worker/wrangler.jsonc`. Cloudflare Workers Builds is configured for the `worker/` root, production branch `main`, with:
```bash
npm run typecheck && npm test
npx wrangler d1 migrations apply chargewise --remote
npx wrangler deploy
```

Use the configured build pipeline for normal production deploys. For manual deployment, first confirm the Cloudflare account and Worker target. Do not run remote migrations from an unreviewed branch.

Worker secrets must be set through Cloudflare's secret management, not committed to `wrangler.jsonc`. Public/non-secret values may be configured as Worker vars. The current Worker supports Firebase project ID and optional service-account JSON for the account-deletion operation; token verification itself uses public JWKS keys.

## 4. Environment variables

### Frontend: `frontend/.env.example`

| Variable | Purpose |
|---|---|
| `VITE_PRIMARY_API_BASE_URL` | Primary API base including `/api/v1` |
| `VITE_FALLBACK_API_BASE_URL` | Optional legacy API base including `/api/v1` |
| `VITE_API_BASE_URL` | Backward-compatible legacy alias |
| `VITE_MAP_TILE_URL` | Optional Leaflet raster tile URL template |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | Firebase browser app configuration |
| `VITE_USE_FIREBASE_EMULATORS` | Enable local Firebase emulators |
| `VITE_FIREBASE_AUTH_EMULATOR_URL`, `VITE_FIRESTORE_EMULATOR_HOST`, `VITE_FIRESTORE_EMULATOR_PORT` | Emulator endpoints |

All `VITE_*` variables are public in the browser bundle. Never put server secrets in them.

### Worker: `worker/wrangler.jsonc` and Cloudflare secrets

- `FIREBASE_PROJECT_ID`: Firebase project audience/issuer.
- `APP_ENV`: environment label.
- `CORS_ORIGINS`: optional comma-separated allowed origins.
- `OSRM_BASE_URL`: routing endpoint.
- `OPEN_METEO_ELEVATION_URL`: elevation endpoint.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: optional secret used for Firebase Auth user deletion. Never commit it.

### Legacy backend: `backend/.env.example`

The FastAPI service uses `DATABASE_URL`, `FIREBASE_PROJECT_ID`, optional Firebase Admin credentials, CORS, emulator settings, OSRM/elevation URLs, and optional OCM API key. Use this only when running or maintaining the legacy stack.

## 5. Local development

### Frontend
```bash
cd frontend
npm ci
cp .env.example .env.local
npm run dev
```

### Worker + local D1
```bash
cd worker
npm ci
npm run db:migrate:local
npm run dev
```

Local D1 is isolated from production. The currently declared `db:seed:local` script points to `worker/seed/seed.sql`, which is not present in the repository tree; do not rely on it until repaired.

### Legacy FastAPI/PostgreSQL stack
```bash
docker compose up -d
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
alembic upgrade head
python scripts/seed.py
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

The root Dockerfile used by Render runs migrations, seed, and Cloudflare snapshot import before starting FastAPI. Be aware of those startup side effects. Do not assume it is a passive API container.

## 6. Deployment verification

After a frontend release:
1. Confirm Vercel deployment is READY.
2. Confirm the custom domain is attached to the expected deployment.
3. Open landing, sign-in, stations, station detail, and authenticated flows where test credentials are available.
4. Check browser console/network for failed chunks, API calls, tile requests, and static snapshot assets.
5. Confirm favicon/metadata after a hard refresh.

After a Worker release:
1. Confirm build/typecheck/test stage passed.
2. Confirm migrations completed against the intended D1 database.
3. Check `GET /` and `GET /health`.
4. Exercise public station listing and an authenticated read/write in a safe test account.
5. Inspect Worker logs and D1 read/write metrics.
6. Verify failover behaviour only in a controlled test; do not intentionally take production dependencies down without an approved maintenance plan.

## 7. Rollback

- **Frontend:** redeploy the previous known-good Vercel deployment or revert the frontend commit. Confirm domain alias after rollback.
- **Worker:** redeploy the previous known-good Worker build/commit. D1 schema rollback is not automatic; use forward corrective migrations. Do not drop tables or restore a backup without an explicit recovery plan.
- **Database:** preserve backups/exports before migrations and imports. D1 and PostgreSQL require separate recovery procedures.
- **Secrets:** restore from the provider secret store; never place secret values in Git to make rollback easier.

## 8. Cost, quotas, and availability

Free-tier quotas and provider limits can change. Consult current Cloudflare, Vercel, Firebase, Render, OSRM, and Open-Meteo documentation before relying on exact limits. D1 read/write quotas can cause service degradation; use indexed, bounded queries and cache public GET responses. The public OSRM demo is best-effort and is not a production SLA.
