// Firebase ID-token verification without firebase-admin (unavailable in
// Workers): RS256 signature against Google's securetoken JWKS, aud/iss/exp
// checks. Mirrors backend/app/core/firebase.py public-key path.

export interface FirebaseClaims {
  sub: string;
  email?: string;
  name?: string;
  role?: string;
  admin?: boolean;
  [key: string]: unknown;
}

const JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

let jwksCache: { keys: Map<string, CryptoKey>; expiresAt: number } | null = null;

async function getKeys(): Promise<Map<string, CryptoKey>> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error("jwks_fetch_failed");
  const data = (await res.json()) as { keys: Array<JsonWebKey & { kid: string }> };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of data.keys) {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(jwk.kid, key);
  }
  const cacheControl = res.headers.get("cache-control") ?? "";
  const maxAge = Number(/max-age=(\d+)/.exec(cacheControl)?.[1] ?? 3600);
  jwksCache = { keys, expiresAt: Date.now() + Math.min(maxAge, 86400) * 1000 };
  return keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function verifyFirebaseToken(
  token: string,
  projectId: string,
): Promise<FirebaseClaims | null> {
  try {
    const [headerB64, payloadB64, signatureB64] = token.split(".");
    if (!headerB64 || !payloadB64 || !signatureB64) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(headerB64)));
    if (header.alg !== "RS256" || !header.kid) return null;
    const claims = JSON.parse(
      new TextDecoder().decode(b64urlToBytes(payloadB64)),
    ) as FirebaseClaims & { aud?: string; iss?: string; exp?: number; iat?: number };
    const now = Math.floor(Date.now() / 1000);
    if (claims.aud !== projectId) return null;
    if (claims.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!claims.sub || typeof claims.exp !== "number" || claims.exp <= now) return null;
    if (typeof claims.iat === "number" && claims.iat > now + 300) return null;
    const keys = await getKeys();
    const key = keys.get(header.kid);
    if (!key) return null;
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlToBytes(signatureB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`),
    );
    return valid ? claims : null;
  } catch {
    return null;
  }
}

export function roleFromClaims(claims: FirebaseClaims): "admin" | "user" {
  if (claims.role === "admin" || claims.admin === true) return "admin";
  return "user";
}
