# API reference

**Primary API:** `https://chargewise-api.samarthr.workers.dev/api/v1`  
**Legacy API:** configured by `VITE_FALLBACK_API_BASE_URL` or production default in `frontend/src/lib/api.ts`.  
**Implementation:** `worker/src/index.ts` (primary), `backend/app/api/v1/` (legacy).

This document describes the current Worker API at a domain/endpoint-group level. For exact request and response fields, inspect the validation/serializer functions and schemas in the implementation before changing a client contract.

## Conventions

- JSON request and response bodies unless a route returns HTTP 204.
- Protected routes use `Authorization: Bearer <Firebase ID token>`.
- UUID path parameters are validated by the Worker.
- The Worker applies a per-isolate rate limit of approximately 120 requests per minute per observed client IP. This is an in-memory isolate guard, not a globally coordinated rate limiter.
- Public GET responses use short-lived cache headers; authenticated and mutation responses default to private/no-store.
- Pagination and maximum limits are endpoint-specific. Station listing caps page size at 100. Notifications/activity cap page size at 50.
- Do not rely on undocumented response fields. Update frontend types, backend serializers, tests, and this document together when a contract changes.

## Health and service discovery

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` | Public | API identity, API base, health/docs paths |
| GET | `/health` | Public | D1 readiness check and compatibility health fields |

## Public discovery

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/v1/stations` | Public | Paginated station listing and filters |
| GET | `/api/v1/stations/regions` | Public | Region/state station summary |
| GET | `/api/v1/stations/nearby` | Public | Nearby station search |
| GET | `/api/v1/stations/{station_id}` | Public | Station details |
| GET | `/api/v1/operators` | Public | Operator catalogue |
| GET | `/api/v1/operators/{operator_id}` | Public | Operator detail |
| GET | `/api/v1/amenities/nearby` | Public | Nearby amenities |
| GET | `/api/v1/vehicles/catalog` | Public | EV reference catalogue |
| GET | `/api/v1/analytics/overview` | Public | Analytics summary |

Station filters and query parameters are implemented in `listStations`, `nearbyStations`, and `stationRegions` in `worker/src/index.ts`. Confirm the current code for supported filter names and defaults before extending a client.

## Authenticated user routes

| Method | Path | Purpose |
|---|---|---|
| GET/PATCH/DELETE | `/api/v1/users/me` | Current profile, profile update, account deletion |
| GET/PATCH | `/api/v1/users/me/preferences` | Read/update user preferences |
| GET/POST | `/api/v1/vehicles` | List/create vehicles |
| GET/PATCH/DELETE | `/api/v1/vehicles/{vehicle_id}` | Read/update/delete an owned vehicle |
| POST | `/api/v1/trips/plan` | Plan a trip; request may save the result |
| GET | `/api/v1/trips` | List saved trips |
| GET/PATCH/DELETE | `/api/v1/trips/{trip_id}` | Read/update/delete an owned trip |
| GET | `/api/v1/notifications` | List notifications |
| PATCH | `/api/v1/notifications/{notification_id}` | Update read state |
| PATCH | `/api/v1/notifications/read-all` | Mark notifications read |
| GET | `/api/v1/activity` | List activity items |

All resource operations must enforce authenticated ownership in the Worker. Do not trust a user ID supplied by the browser as an authorization decision.

## Admin routes

Admin requests are dispatched through `adminRoute` after `requireAdmin`. The current implementation includes station/operator/connector management, verification, amenities, CSV import, duplicate review/resolution, data-quality reporting, and audit-log access. Inspect `adminRoute` in `worker/src/index.ts` for exact route and payload contracts.

## Authentication

1. Firebase Authentication signs in the user and issues an ID token.
2. The frontend sends that token as a bearer token for protected API calls.
3. The Worker verifies RS256 signature using Google's Secure Token JWKS and validates audience, issuer, subject, and expiry against `FIREBASE_PROJECT_ID`.
4. Admin operations require admin claims and an active server-side user record/role.
5. Never decode a JWT in the browser and treat the decoded payload alone as trusted.

## Failover semantics

The frontend API client in `frontend/src/lib/api.ts` uses Cloudflare Worker as primary. When a retryable primary failure opens its 60-second circuit, eligible GET requests may be sent to the configured legacy API. Mutations are not failed over; they are blocked until primary is healthy again.

The two APIs use separate databases. A fallback GET may return stale or inconsistent information. Failover is a continuity measure, not replication or a guarantee of read-after-write consistency.

## Error handling

- 4xx errors represent request/auth/validation/resource errors and may contain actionable API details.
- 5xx/network/timeout errors are sanitized in the frontend before being displayed.
- Do not expose stack traces, internal hostnames, service names, or credentials in UI.
- Treat 401 as authentication failure, 403 as authorization failure, 404 as missing resource, 422 as validation failure, and 429 as rate limiting.
