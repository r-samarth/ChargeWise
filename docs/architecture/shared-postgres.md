# ChargeWise shared PostgreSQL architecture (migration branch)

Status: **development foundation only — not production-ready**.

This document describes the target architecture being developed on
`feat/shared-postgres-platform-architecture`. It does not change the live
production topology.

## Target topology

```text
Browser
  |
  v
Vercel: React/Vite frontend (presentation only)
  |
  | HTTPS / versioned API contract
  v
Cloudflare Worker: primary API + Firebase ID-token verification
  |
  | Hyperdrive (pooled PostgreSQL connection)
  v
Supabase PostgreSQL (Mumbai, ap-south-1) + PostGIS
  ^
  | TLS PostgreSQL connection / SQLAlchemy pool
  |
Render: FastAPI services and controlled background jobs

Firebase Authentication remains the identity provider.
```

The frontend must never connect to PostgreSQL, Hyperdrive, or a privileged
Supabase key. It calls only the versioned API. UI changes and frontend deploys
therefore remain independent of database internals.

## Environments and isolation

- Production remains on the existing D1/Render topology until an approved cutover.
- Supabase project `chargewise-platform` is a separate development database.
- Do not copy production user records into development without an approved,
  privacy-reviewed data migration. Use synthetic fixtures for development.
- No production domains, production secrets, or production database bindings
  are changed by this branch.
- Preview deployments must use preview API/database credentials, never production
  credentials.

## Ownership boundaries

| Concern | Owner |
| --- | --- |
| UI, routing, state, static assets | Vercel frontend |
| Public and authenticated API contract | Cloudflare Worker |
| Identity, password, sessions, token issuance | Firebase Authentication |
| Application records, relationships, geospatial queries | Supabase PostgreSQL |
| Legacy/long-running Python workloads and scheduled jobs | Render |
| Schema history | Versioned SQL migrations in repository |
| CI validation | GitHub Actions |

Firebase UID is the external identity key. Application user rows are keyed by
UUID and contain a unique `firebase_uid`. Never store passwords in the app DB.

## Database safety

- All application tables have RLS enabled and no `anon` or `authenticated`
  table grants. Only trusted server-side database roles may access application
  data. This design deliberately does not use the Supabase Data API as an
  application API.
- Never place database URLs, passwords, service-role keys, or Firebase service
  account JSON in source control or Vercel browser-exposed variables.
- Use distinct least-privilege credentials for Worker runtime, Render runtime,
  and migration jobs. Keep DDL privileges out of runtime roles.
- Prefer pooled connections for horizontally scaled/edge callers. Render's
  long-lived service uses a bounded SQLAlchemy pool.
- Use PostGIS geography indexes for nearby search; do not calculate global
  distance by scanning every station.
- Schema changes are additive, reviewed, reversible where possible, and run
  through migrations. Never edit a migration already applied to an environment.

## Migration status

The development Supabase project has the baseline application schema and
PostGIS installed. The database is empty; no D1 or Render production data has
been copied. The schema includes the existing application entities and the
D1-era preferences, notifications, and activity tables.

The Worker now contains a D1-compatible PostgreSQL adapter and selects it only
for `APP_ENV=staging` requests when a `HYPERDRIVE` binding is present. It
translates the current route layer's positional parameters, `INSERT OR IGNORE`,
integer boolean comparisons/bindings, and atomic `batch()` calls. Unit tests
cover these behaviours. Production remains on D1. The live Hyperdrive binding,
credentialed database role, and staging deployment are not yet provisioned;
therefore the adapter has not been integration-tested against the remote
Supabase database and is not ready for production. Full API route compatibility
and PostGIS query parity remain explicit cutover gates.

The Render FastAPI service already uses SQLAlchemy/PostGIS, but its existing
Render database is a free Oregon instance with an expiry date. Do not treat it
as the shared production database. Its service currently deploys from `main`;
this branch must not change that deployment setting.

## CI/CD policy

GitHub Actions should validate pull requests before merge:

1. Worker TypeScript typecheck and unit tests.
2. Backend Python tests and lint/type checks when configured.
3. Frontend lint/typecheck/build.
4. Migration SQL/schema checks against an ephemeral or isolated database.
5. Dependency/security checks.

Deployments are a separate concern. Preview builds may run automatically, but
production deploys must be gated by an explicit release approval and a protected
main-branch merge. Do not run database migrations automatically on every web
service boot. Use a dedicated, auditable migration job.

## Cutover gates (all required)

- Worker adapter and API contract tests pass against PostgreSQL.
- Render and Worker use the same database and independently verified credentials.
- Frontend contract tests pass without direct database coupling.
- Data migration has a backup, dry-run, counts, FK validation, deduplication
  report, and a documented rollback plan.
- Read/write smoke tests, Firebase auth tests, geospatial correctness tests,
  load tests, and failure-mode tests pass.
- Production secrets, bindings, and service settings are reviewed.
- User explicitly approves merge and production deployment.

Until then, D1 remains the production source of truth.


## Development database security review (2026-12-22)

The Supabase security advisor currently reports:

- `public.spatial_ref_sys` has RLS disabled. Its table privileges have been revoked
  from `PUBLIC`, `anon`, and `authenticated`, so the Data API roles cannot
  access it. Supabase still flags it because the table-level RLS flag is off.
  Supabase recommends the following remediation, but it has deliberately **not**
  been executed because enabling RLS without a deliberate access policy can
  break spatial metadata lookups:
  `ALTER TABLE public.spatial_ref_sys ENABLE ROW LEVEL SECURITY;`
- PostGIS exposes three `st_estimatedextent` SECURITY DEFINER overloads to
  client roles according to both the advisor and `has_function_privilege`
  checks. A revoke attempt did not change the extension-owned ACLs (the
  functions are owned by `supabase_admin`), so this remains unresolved and must
  be handled by the extension owner/provider before production cutover. Do not
  claim these functions are restricted.
- PostGIS and pg_trgm are installed in `public`; Supabase's advisor recommends
  keeping extensions outside exposed schemas. Moving PostGIS is not supported
  with a simple `ALTER EXTENSION ... SET SCHEMA` on this project, so do not
  attempt that as a routine migration.

These findings are specific to the isolated development project, not the
existing production database. Re-run Supabase security/performance advisors
after role provisioning and before any production cutover.
