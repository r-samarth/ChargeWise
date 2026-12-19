# Repository instructions for AI agents

These instructions apply to the entire ChargeWise repository unless a deeper `AGENTS.md` overrides them.

## Before changing anything

1. Read `README.md`, `docs/README.md`, `docs/architecture.md`, and the relevant feature document.
2. Inspect the actual implementation and tests. Documentation and comments can be stale; code, deployed configuration, and current tests are the source of truth for implementation behaviour.
3. Identify which runtime is affected: frontend, Cloudflare Worker/D1, legacy FastAPI/PostgreSQL, Firebase, or data/notebooks.
4. Check the current branch, working tree, and recent commits before editing. Do not overwrite unrelated work.
5. Never infer production secrets, IDs, credentials, or environment values. Use placeholders in examples.

## Non-negotiable product rules

- Never invent charger availability, station operating status, connector power, pricing, opening hours, amenity hours, or ratings.
- Distinguish database record existence, `is_active`, verification status, operational status, and live connector availability.
- Mark estimates and fallbacks explicitly. Route fallback geometry is approximate and must not be presented as a verified road route.
- Keep user-facing infrastructure errors generic; do not expose internal provider names, hostnames, stack traces, or deployment details.
- Never log access tokens, service-account JSON, passwords, full payment data, or unnecessary personal data.
- Do not use the legacy API as a write target during primary outages.

## Architecture invariants

- Production frontend: React 19 + Vite + TypeScript, deployed through Vercel.
- Primary API: TypeScript Cloudflare Worker in `worker/`, base path `/api/v1`.
- Primary application database: Cloudflare D1, bound as `DB` in `worker/wrangler.jsonc`.
- Identity: Firebase Authentication. The Worker verifies Firebase ID-token signatures and claims using Google's Secure Token JWKS.
- External trip-planning integrations: OSRM routing and Open-Meteo elevation; both are best-effort and have fallback behaviour.
- Legacy API: FastAPI in `backend/`, with PostgreSQL/PostGIS. The frontend's optional backup is read-only GET failover. D1 and PostgreSQL are independent stores; there is no automatic bidirectional replication.
- Homepage station map: static snapshot files `frontend/public/data/india-stations-01.json` through `india-stations-06.json`; do not replace this with a live API dependency unless explicitly requested.
- The station snapshot includes inactive records; preserve active/inactive distinction and do not call every row an operational charger.

## Safe development

- Do not run destructive SQL, database resets, remote D1 migrations, seed/import jobs, user deletion, or production mutations without explicit task scope and confirmation.
- Never edit an applied migration. Add a new numbered migration and update schema documentation.
- Do not change production environment variables or secrets from code changes.
- Keep frontend and Worker API contracts compatible. If a response shape changes, update both consumers and tests.
- Preserve authentication and ownership checks on all protected resources.
- Avoid adding dependencies when the existing stack can solve the problem.
- Do not commit generated build output, local database files, secrets, or personal data.

## Validation

For frontend changes:
```bash
cd frontend && npm ci && npm test && npm run build
```

For Worker changes:
```bash
cd worker && npm ci && npm run typecheck && npm test
```

For legacy backend changes:
```bash
cd backend && pytest -v
```

Run the relevant checks and report exact results. If a command was not run, say so. A deployment marked READY is not proof that every feature or outage scenario was tested.

## Documentation expectations

- Update the relevant docs and changelog in the same change as behaviour/schema/configuration changes.
- Record current owner/source of truth, environment variables, commands, side effects, rollback, and known limitations.
- Never state that a service, workflow, release, test, migration, or backup exists unless verified in the repository/provider.
- Keep historical/legacy architecture clearly labelled as legacy.
- For new endpoints, document method, path, auth, query/body, response, errors, ownership, and tests.
- For data snapshots, record export date, row counts, active/inactive semantics, source, and refresh procedure.

## Completion report

Summarize changed files, commit SHA, checks actually run, deployment state if checked, unresolved risks, and any manual steps still required.
