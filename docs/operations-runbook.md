# Operations runbook

This runbook covers first-response checks for the live ChargeWise system. It is not a substitute for provider incident procedures.

## 1. Health endpoints

- Frontend: https://chargewise.samarth-r.dev
- Primary API root: https://chargewise-api.samarthr.workers.dev/
- Primary API health: https://chargewise-api.samarthr.workers.dev/health

The Worker health endpoint performs a small D1 readiness query and returns `ok` or `degraded`. Legacy compatibility keys in the response do not mean PostgreSQL/PostGIS/Firestore are being used by the Worker; inspect `d1` and `db_error`.

## 2. Frontend service states

The API client exposes:
- `primary`: primary Worker path currently considered healthy.
- `backup`: primary circuit is open and GET requests may use the legacy API.
- `unavailable`: the frontend has detected retryable failure of both services.

The primary circuit cooldown is 60 seconds. A write attempted while the primary circuit is open is blocked locally. It is not queued or sent to the legacy service.

The application makes one lightweight one-row station request at startup to detect a complete outage. The homepage static map does not use that request for marker data.

## 3. First response to outage

1. Check the frontend domain and Vercel deployment state.
2. Check Worker root and `/health`.
3. Inspect Cloudflare Worker logs, request volume, D1 read/write metrics, and quota status.
4. If D1 is unavailable or quota-limited, do not repeatedly retry broad scans. Check query bounds/indexes and cache behaviour.
5. Check OSRM/Open-Meteo separately. Their failure may degrade trip planning but should not be confused with D1/API failure.
6. Check Render legacy health only if fallback is relevant.
7. Confirm the user-facing status is generic and does not reveal internal provider diagnostics.
8. After recovery, test public reads and a safe authenticated operation.

## 4. D1 quota/performance incident

- Prefer bounded, indexed queries and pagination.
- Avoid full-table counts/scans on high-traffic public paths.
- Use short public cache headers where data can tolerate them.
- Review Worker query plans/indexes and row-read metrics before changing limits.
- Do not upgrade a paid plan or change account billing as an automated incident response.
- Record start/end time, observed quota, affected routes, mitigation, and follow-up actions.

## 5. Data consistency after fallback

GET failover can return data from PostgreSQL while D1 is unavailable. The stores are not replicated. After a prolonged outage:
- do not assume fallback reads include the latest D1 writes;
- do not replay user mutations into PostgreSQL;
- when D1 returns, compare important user and application records using a reviewed reconciliation process;
- preserve backups before any import/export;
- document any known data gap.

## 6. Static map incident

If markers fail:
1. Check that all six `/data/india-stations-XX.json` assets return HTTP 200.
2. Validate JSON tuple shape and expected row totals.
3. Check browser console for parsing errors.
4. Check OSM tile requests separately; tiles may fail while marker data still loads.
5. Confirm that inactive records remain visually distinct and marker IDs route to station details.
6. Do not regenerate station coordinates from state centroids or synthetic distributions.

## 7. Security incident

- Revoke/rotate exposed credentials immediately through the owning provider.
- Remove the secret from active deployment configuration and source history where appropriate; a Git revert alone does not revoke it.
- Review Firebase admin claims and affected accounts.
- Preserve relevant logs without copying secrets or unnecessary personal information into issues.
- Follow provider incident and data breach obligations.

## 8. Incident record template

Record: timestamp and timezone; affected component/routes; customer impact; observed evidence; mitigation; data consistency impact; recovery verification; follow-up owner; and whether a release or migration is needed.
