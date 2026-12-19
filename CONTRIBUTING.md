# Contributing to ChargeWise

Thanks for helping improve ChargeWise. Please keep changes focused, verifiable, and consistent with the product's trust and data-integrity requirements.

## Workflow

1. Read [AGENTS.md](AGENTS.md), [README.md](README.md), and the relevant [documentation](docs/README.md).
2. Create a focused branch from an up-to-date `main`.
3. Inspect the current implementation and tests before editing.
4. Keep the change small; avoid unrelated refactors.
5. Add or update tests for behaviour changes.
6. Update API/schema documentation and `CHANGELOG.md` when relevant.
7. Run the relevant checks and include exact results in the pull request.
8. Open a pull request with motivation, implementation summary, testing evidence, deployment/migration notes, and rollback considerations.

## Code expectations

- TypeScript strictness and existing project conventions in frontend/Worker.
- Python typing, Pydantic validation, and existing FastAPI patterns in legacy backend.
- Bound SQL parameters for user-controlled values.
- Explicit authentication and ownership checks.
- Honest unknown/estimated/fallback states.
- No secrets, production database exports, or unnecessary personal data in commits.

## Checks

```bash
cd frontend && npm ci && npm test && npm run build
cd worker && npm ci && npm run typecheck && npm test
cd backend && pytest -v
```

Run only the checks relevant to your change, but report clearly what was and was not run. A green build does not replace browser/API integration testing.

## Pull request template

Include:
- **Why:** user or engineering problem.
- **What changed:** key implementation details.
- **Data/API impact:** schema, contract, compatibility, and migration notes.
- **Validation:** commands and results.
- **Deployment:** affected service and configuration.
- **Rollback:** safe rollback path and any irreversible data operation.
