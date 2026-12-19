# Security policy

## Reporting a vulnerability

Please do not disclose exploitable vulnerabilities, credentials, personal data, or production database details in a public issue. Contact the repository maintainer privately through the GitHub profile or repository owner contact channel and include:
- affected component and version/commit;
- concise impact and reproduction steps;
- proof-of-concept only where safe;
- suggested mitigation, if known.

Allow time for triage and remediation before public disclosure.

## Security expectations

- Firebase ID tokens are required for protected API routes.
- Admin access must be enforced server-side; never trust client-side role flags.
- User-owned resources must be scoped to the authenticated user.
- Do not commit credentials, private keys, service-account JSON, tokens, or production database dumps.
- Rotate any credential that may have been exposed; deleting it from the latest commit is not sufficient.
- Keep dependencies and hosting runtimes patched.
- Validate input and use parameterized database queries.
- Avoid logging secrets or unnecessary personal data.
- Keep customer-facing infrastructure errors sanitized.
- Do not expose internal service endpoints or operational diagnostics in public UI.
