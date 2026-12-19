# Release and versioning process

## 1. Version policy

Use Semantic Versioning (`MAJOR.MINOR.PATCH`) for product releases:
- MAJOR: incompatible API or user-facing contract change.
- MINOR: backward-compatible product capability.
- PATCH: backward-compatible fixes, documentation corrections, and small refinements.

Frontend and Worker package manifests currently both declare `1.0.0`. The repository changelog records the initial documented baseline as **1.0.0**. A package version is not proof that a Git tag or GitHub Release has been published.

## 2. Release checklist

Before a release:
- [ ] Confirm the intended source branch and exact commit SHA.
- [ ] Review changes and ensure secrets/user exports are absent.
- [ ] Run frontend `npm test` and `npm run build`.
- [ ] Run Worker `npm run typecheck` and `npm test`.
- [ ] Run legacy backend tests if its code changed.
- [ ] Review migrations and data compatibility.
- [ ] Update `CHANGELOG.md`, README, and affected docs.
- [ ] Confirm Vercel and Cloudflare deployment build statuses.
- [ ] Smoke-test public routes and safe authenticated flows.
- [ ] Verify rollback target and database recovery constraints.

## 3. Publish a GitHub release

For a release, create an annotated Git tag (for example `v1.0.0`) pointing to the verified release commit and publish a GitHub Release using the same tag. Include:
- version and release date;
- concise summary;
- features/fixes;
- migration/configuration notes;
- known limitations;
- exact commit SHA;
- test and deployment evidence.

Do not publish a release solely because a package manifest says `1.0.0`. If tag/release creation is unavailable, leave it explicitly pending and do not claim it was published.

## 4. Rollback

Rollback the frontend and Worker independently to known-good deployment commits. Database migrations are not automatically reversible; use a forward corrective migration or a separately reviewed backup restore. Do not assume reverting application code reverses data changes.
