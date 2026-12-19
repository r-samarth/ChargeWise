# ChargeWise documentation index

This folder is the engineering reference for the current repository. Read the current architecture first; legacy implementation notes are explicitly marked.

## Start here

| Document | Audience | What it answers |
|---|---|---|
| [Architecture](architecture.md) | Everyone | What runs in production, how components communicate, and which system owns data |
| [AI agent guide](ai-agent-guide.md) | AI agents and engineers | Repository rules, safe change workflow, invariants, and how to avoid stale assumptions |
| [API reference](api-reference.md) | Frontend/backend engineers | API base URL, authentication, endpoint groups, request semantics, errors, and failover |
| [Database design](database-design.md) | Backend/data engineers | D1 schema ownership, legacy PostgreSQL schema, migrations, and consistency boundaries |
| [Data sources](data-sources.md) | Data engineers/product | Provenance, verification rules, licenses, station snapshot and refresh expectations |
| [Deployment](deployment.md) | DevOps/release engineers | Environments, hosting, secrets, build/deploy, local development, and rollback |
| [Operations runbook](operations-runbook.md) | On-call/maintainers | Health checks, incident triage, degraded mode, data recovery, and escalation |
| [Release process](release-process.md) | Maintainers | Versioning, changelog, release notes, tags, and validation checklist |
| [Firebase setup](firebase-setup.md) | Identity maintainers | Current Firebase Auth role and emulator use |
| [Design system](design-system.md) | Frontend/design | Brand assets, visual tokens, and accessibility rules |
| [Market research](market-research.md) | Product/data research | Historical EV-market research; not a live station registry |

Repository-level guidance:
- [AGENTS.md](../AGENTS.md) — instructions for AI agents and automated contributors.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — contribution workflow.
- [SECURITY.md](../SECURITY.md) — vulnerability reporting and security expectations.
- [CHANGELOG.md](../CHANGELOG.md) — manually maintained project changes.

## Source-of-truth order

When information conflicts, use this order:

1. Current production configuration and code on the deployed commit.
2. Current migrations and automated tests.
3. Environment examples and deployment manifests.
4. This documentation, updated to match the above.
5. Historical notes, old commit messages, and external summaries.

Never use old FastAPI/PostgreSQL/Firestore documentation as the description of the current primary production path without checking the current Worker and D1 implementation.

## Current state summary

- Frontend: Vercel-hosted React/Vite SPA.
- Primary API: Cloudflare Worker.
- Primary application database: Cloudflare D1.
- Identity: Firebase Authentication.
- Legacy fallback: FastAPI + PostgreSQL/PostGIS; frontend GET-only failover, not a replicated database.
- Homepage station map: static six-part snapshot, separate from API requests; OpenStreetMap tiles are still remote.
