# Shared PostgreSQL staging runbook

This runbook is for the isolated development project only. It does not authorize
or perform a production cutover.

## Development database

- Supabase project: `chargewise-platform`
- Project ref: `vvbntyzfwdgmgdorjdzh`
- Region: Mumbai (`ap-south-1`)
- Database: PostgreSQL 17 with PostGIS
- Schema baseline: `supabase/migrations/20261222171337_initial_chargewise_shared_postgres.sql`
- Data: schema only; no production user or station data was copied.

Use Supabase Dashboard → Connect to obtain connection details. Never paste a
password into GitHub, a source file, a Vercel `VITE_*` variable, or a pull
request. Use separate runtime roles for Worker and Render, with only the
application table permissions they require. Keep DDL and migration privileges
separate from runtime credentials.

## Render staging service

A separate staging-only Blueprint is defined in `render.staging.yaml`.
The existing root `render.yaml` remains dedicated to the production service
and legacy database. The staging Blueprint is configured with
`autoSync: false`, uses the feature branch, Singapore region, free plan, and
`autoDeploy: false`; it does not replace or modify production.

After reviewing the Blueprint diff, sync the Blueprint in Render. The staging
service intentionally requires `DATABASE_URL` to be configured as a secret
in the Render Dashboard before it can pass its health check.

For Render, copy the Supabase **Session Pooler** connection string from
Supabase Dashboard → Connect → Session pooler. Supabase documents this mode
for persistent backend services on IPv4-only networks. Keep the full URI in
Render's secret environment variable only. The app normalizes
`postgres://` / `postgresql://` to the psycopg SQLAlchemy driver.

The staging service also marks `FIREBASE_SERVICE_ACCOUNT_JSON` as a Render-only
secret input so Firestore-backed preferences/notification workflows can be
exercised in staging. Copy the credential from the trusted Firebase service
account source into Render's secret field; never copy it into GitHub or Vercel.

The staging service starts FastAPI directly and does not run migrations or
seed scripts during web-service boot. Apply reviewed migrations as a separate
operation before the first staging health check. The database URL must point to
the remote Supabase project; the app now fails closed if `APP_ENV=staging`
(or `production`) is paired with localhost.

The staging service uses a deliberately small SQLAlchemy pool:
- pool size: 3
- max overflow: 2
- recycle: 30 minutes
- connect timeout: 10 seconds

## Cloudflare Worker / Hyperdrive

The Worker now has a D1-compatible PostgreSQL adapter in
`worker/src/postgres-adapter.ts`. Staging requests select it only when
`APP_ENV=staging`; production continues to use the existing D1 binding. The
adapter translates positional parameters, D1 `INSERT OR IGNORE`, integer
boolean comparisons/bindings, and atomic `batch()` operations. Focused unit
tests cover those translations and rollback behaviour. This is an incremental
compatibility layer, not proof of complete dialect equivalence: the full route
suite still needs to be exercised against a live staging database before
cutover.

The target Cloudflare connection is Hyperdrive → Supabase PostgreSQL. Cloudflare's
Supabase integration guide explicitly recommends the **direct** database
connection string for Hyperdrive (not Supabase's pooler); Hyperdrive provides
the Worker-side connection pooling. Create a dedicated least-privilege Worker
database role, then create a Hyperdrive configuration using the direct host,
port 5432, database name, role, and password. Bind the returned Hyperdrive ID
as `HYPERDRIVE` and enable `nodejs_compat` before enabling any PostgreSQL
code path. Keep the credential in the Hyperdrive configuration, not in Git.

Do not point the production Worker at this development database. The
PostgreSQL adapter, SQL dialect conversion, transaction semantics, and
read/write contract tests remain required before this target can be enabled.

## Vercel frontend

The frontend already uses an API base URL abstraction and does not connect to
D1 or PostgreSQL directly. Keep it that way.

For an isolated preview, configure the Vercel Preview environment variable
`VITE_PRIMARY_API_BASE_URL` to the staging API URL. Do not change the
Production value until a separately approved cutover. Never expose
`DATABASE_URL`, database passwords, Hyperdrive connection strings, or
server-side Firebase credentials through any `VITE_*` variable.

## Cutover gates

Before merging or changing production:

1. Finish and test the Worker PostgreSQL adapter against the Supabase schema.
2. Provision separate Worker and Render runtime roles and verify their grants.
3. Run backend migrations in a controlled migration job; do not migrate on boot.
4. Run authenticated read/write, transaction, PostGIS, and API contract tests.
5. Verify Render and Worker point to the same Supabase project and use distinct
   runtime credentials.
6. Complete a D1/legacy PostgreSQL data inventory, backup, dry-run, deduplication,
   row-count and foreign-key reconciliation, and rollback plan.
7. Verify staging end-to-end, including frontend previews and failure handling.
8. Obtain explicit approval before any production secret, binding, data, or
   deployment change.

Until every gate passes, production continues to use its existing D1/Render
arrangement and Supabase development remains isolated.

## Worker adapter test coverage

The CI workflow runs the Worker adapter unit tests without credentials and an
optional live PostgreSQL integration test when `DATABASE_URL` is present.
The CI PostgreSQL service is disposable and contains no production data.

## Cloudflare Wrangler environments

`worker/wrangler.jsonc` enables `nodejs_compat` and defines a separate
`staging` environment with `APP_ENV=staging`. The production top-level
configuration still declares its existing D1 binding. Before deploying the
staging Worker, create the Hyperdrive configuration and add its ID as the
`HYPERDRIVE` binding to the staging environment in Wrangler/Cloudflare.
Do not reuse the production D1 binding as a staging fallback. The Worker
returns a service-unavailable response if staging is selected without
Hyperdrive rather than silently using another database.


## Station audit and data-quality rollout

The staging database has the audit schema and a prepared batch record for
`ChargePakka Station Verification Final PDF.pdf` (report version
`2026-12-23-final`, baseline 27,289 active stations). The PDF SHA-256 is
`3db4adfbe3cf5e573adcd54d81e5a87b05c7b4077353be1ed8b659d4cd384077`.

The current production D1 read-only inventory is 29,682 total station rows:
27,289 active and 2,393 inactive. The 27,289 active count exactly matches the
report's audited universe; do not treat inactive rows as extra active stations.
The report also calls out a homepage snapshot of 27,291 and 295 ID-churn
records; reconcile those separately.

The PDF includes station-level Appendix A entries A1-A2592 (contradicted) and
Appendix B entries B1-B13130 (not found). It does not include per-station rows
for the confirmed-operational, confirmed-location-only or plausible groups.
The report names separate evidence/master.json, master.csv and corrected JSON/CSV
files; request those source artifacts if available before assigning the remaining
11,567 station verdicts. Never distribute aggregate counts across arbitrary
station IDs.

### Safe application sequence

1. Import the active/inactive D1 baseline into Supabase staging with original
   UUIDs, source IDs, operator relationships and connector rows. Keep the
   production D1 database read-only.
2. Import Appendix A/B as audit rows, retaining each report reference, baseline
   fields, evidence URLs, corrections and unresolved notes.
3. Match by exact coordinates plus station name/operator/city/state. Record
   the match method and score. Ambiguous or multiple candidates stay in review.
4. Apply a correction only when the report provides an explicit corrected value
   and a site-specific evidence URL. Store the prior value and new value in
   station_field_evidence. Unresolved values remain unchanged.
5. Record duplicate groups; do not physically delete. Only after manual or
   second-source confirmation, choose a canonical row and soft-retire duplicates.
6. Assign planner_eligible only to confirmed-operational public stations with
   valid CCS2/CHAdeMO connectors >=20 kW and per-connector power evidence.
   Assign navigation_eligible only when the destination pin is supported.
7. Reconcile counts, coordinates, connector counts and a sample of route plans.
   Do not merge or deploy this staging dataset into production without explicit
   approval.

Current staging has the trust schema, 158 imported operator rows and a prepared
audit batch, but no station rows or imported audit entries. New rows default to pending and fail closed in
the planner/navigation gates.
