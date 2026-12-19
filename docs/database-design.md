# Database design and data ownership

## 1. Production source of truth

**Cloudflare D1 is the primary production application database.** Its schema is defined by ordered SQL migrations in `worker/migrations/`. The Worker binds the database as `DB` in `worker/wrangler.jsonc`.

The legacy FastAPI service uses a separate PostgreSQL 16/PostGIS database. It is not a synchronous replica of D1. The two databases may contain different records and user state. Do not assume that a write to one appears in the other.

## 2. Ownership matrix

| Domain | Primary production owner | Notes |
|---|---|---|
| Credentials, sessions, email verification, password reset | Firebase Authentication | Passwords are never stored in application DB |
| User profile | D1 `users` | Keyed to Firebase UID |
| Operators, stations, connectors, source records | D1 | Station provenance and verification state are retained |
| Amenities | D1 | Unknown hours/ratings must remain unknown |
| EV reference catalogue | D1 | Reference data, not proof of exact real-world vehicle performance |
| User vehicles | D1 | Owned by authenticated user |
| Trips and trip stops | D1 | Owned by authenticated user |
| Preferences | D1 `user_preferences` | Worker currently returns legacy-compatible `firestoreAvailable` field |
| Notifications and activity | D1 | User-scoped |
| Audit/admin records | D1 | Administrative actions should be auditable |
| Legacy data | PostgreSQL/PostGIS | Separate fallback/legacy dataset; no automatic replication |

## 3. D1 schema

The canonical schema is the migration history, not this prose. Current migrations:
- `worker/migrations/0001_init.sql`
- `worker/migrations/0002_pan_india_indexes.sql`

The initial migration defines user, operator, station, connector, station-source, verification, vehicle/catalogue, trip/stop, amenity, preferences, notifications, activity, and audit-related tables. Review the migration before changing table names, columns, constraints, or indexes.

D1 uses SQLite-compatible types and conventions:
- UUID identifiers are stored as text.
- JSON structures are serialized into text columns where applicable.
- Boolean values use integer 0/1.
- Timestamps are ISO-8601 text.
- Geospatial filtering uses indexed latitude/longitude bounds followed by Haversine distance calculations; this is not PostGIS.

## 4. Legacy PostgreSQL

The `backend/` tree contains SQLAlchemy models, Alembic migrations, repositories, services, and tests for the earlier FastAPI/PostgreSQL implementation. `backend/migrations/versions/0001_initial_schema.py` is the legacy migration baseline.

The root Dockerfile and `render.yaml` deploy that legacy stack. Its database is distinct from D1. Do not run the legacy seed/import process against a database without understanding its side effects; the container command applies Alembic migrations, seeds, imports a Cloudflare snapshot, and starts FastAPI.

## 5. Migration policy

- Never edit a migration already applied to a shared or production database.
- Add the next ordered migration file for schema changes.
- Ensure the migration is safe to apply to existing data.
- Add/adjust Worker tests and any corresponding legacy migration only if legacy compatibility is intentionally maintained.
- Update this document and the API reference in the same pull request.
- Test against a local D1 database first.
- Back up/export data before destructive changes.
- Do not run remote D1 migrations without verifying the account, database name, database ID, branch, and deployment plan.

## 6. Data consistency and recovery

There is no cross-database transaction between D1 and PostgreSQL. The frontend's GET-only failover can serve data from PostgreSQL when D1 is unavailable, but it cannot make the databases consistent. Writes are blocked during primary outage. After restoration, check D1 health and compare critical user/station data before assuming recovery is complete.

Never use a stale legacy read to overwrite primary data automatically. Reconcile data by explicit, reviewed migration with stable identifiers, deduplication, backup, and row-count validation.
