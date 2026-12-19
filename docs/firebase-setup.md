# Firebase setup and identity

## 1. Current production role

Firebase Authentication is ChargeWise's identity provider. It supports the sign-in methods enabled in the Firebase project (the frontend includes email/password and Google sign-in flows), email verification, password reset, and ID-token issuance.

The frontend Firebase client is configured in `frontend/src/lib/firebase.ts`. The Cloudflare Worker verifies Firebase ID tokens in `worker/src/auth.ts` using Google's Secure Token JWKS. The Worker validates the token signature, audience, issuer, subject, and expiry before allowing protected operations.

**Current primary user data storage is D1, not Firestore.** User profiles, preferences, notifications, and activity are handled by the Worker/D1 implementation. The frontend Firebase module still exports a Firestore client and the repository retains Firestore rules, indexes, and emulator tests for compatibility/legacy paths. Do not assume that a Firestore collection is currently authoritative without tracing a live call path.

## 2. Frontend configuration

Copy `frontend/.env.example` to `.env.local` and provide the Firebase Web App configuration:
```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_STORAGE_BUCKET=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_USE_FIREBASE_EMULATORS=false
```

These values are embedded in the browser bundle. They are public client configuration, not server secrets. Never place Firebase Admin service-account JSON, private keys, or database credentials in a `VITE_*` variable.

Add the production website domain to Firebase Authentication's authorized domains. Configure the sign-in providers used by the UI and review email verification/password reset templates.

## 3. Worker configuration

The Worker must use the same Firebase project ID as the frontend:
- `FIREBASE_PROJECT_ID`: token audience and issuer validation.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: optional Cloudflare secret used for the Firebase Auth user-deletion operation. Token verification itself uses Google's public JWKS and does not require an Admin SDK service account.

Set secrets with Cloudflare's secret management. Never commit a service-account file or raw secret to Git.

## 4. Admin authorization

Admin endpoints are checked server-side in the Worker. Admin claims are read from the verified token and checked against the server-side user/role state. A frontend-only flag, hidden route, local storage value, or user-editable profile field must never grant admin access.

When changing role semantics, update `worker/src/auth.ts`, admin authorization in `worker/src/index.ts`, tests, and this document together. Use a controlled administrative procedure to grant/revoke claims; do not add an unauthenticated public admin setup endpoint.

## 5. Local emulators

The repository's `firebase.json` configures local Firebase emulators. The frontend supports:
```bash
firebase emulators:start --only auth,firestore
```

Configure the frontend with `VITE_USE_FIREBASE_EMULATORS=true` and the local emulator URLs from `frontend/.env.example`. The default ports should be read from `firebase.json`; do not assume the values in older documentation are current.

The Firestore rules test suite can be run with:
```bash
firebase emulators:exec --only firestore "npm --prefix tests/firestore test"
```

The Firestore emulator tests validate the retained rules configuration. They do not prove that the current Worker/D1 API is healthy.

## 6. Troubleshooting

- **Invalid token / 401:** verify Firebase project ID consistency, token freshness, browser auth state, and Worker configuration.
- **Admin access denied / 403:** verify the user's current custom claims and server-side role state. Do not work around the check in the frontend.
- **Emulator connection errors:** confirm emulator processes and host/port settings, then restart the frontend.
- **Account deletion failure:** inspect Worker logs without exposing tokens or personal data; confirm the optional service-account secret is configured if the Firebase Auth deletion step requires it.
