import { createPublicKey, verify as verifySignature } from 'node:crypto';

const decodeJson = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid_token');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
};
const bearer = request => {
  const value = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(value);
  return match?.[1] ?? null;
};

/** OIDC/JWKS RS256 verifier. JWKS URL is operator-configured, never token-controlled. */
export function createJwksAuthenticator({ jwksUrl, issuer, audience, fetchImpl = fetch,
  clock = () => Math.floor(Date.now() / 1000), toleranceSeconds = 30,
  cacheTtlMs = 300_000, maxResponseBytes = 256_000 }) {
  const url = new URL(jwksUrl);
  if (url.protocol !== 'https:') throw new TypeError('JWKS URL must use HTTPS');
  if (!issuer || !audience) throw new TypeError('JWT issuer and audience are required');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  let cached = null;
  let expiresAt = 0;
  let pending = null;

  async function getKeys(force = false) {
    if (!force && cached && Date.now() < expiresAt) return cached;
    if (pending) return pending;
    pending = (async () => {
      const response = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error' });
      if (!response.ok) throw new Error('jwks_unavailable');
      const declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > maxResponseBytes) throw new Error('jwks_too_large');
      const body = await response.text();
      if (Buffer.byteLength(body) > maxResponseBytes) throw new Error('jwks_too_large');
      const parsed = JSON.parse(body);
      if (!Array.isArray(parsed.keys) || parsed.keys.length > 100) throw new Error('invalid_jwks');
      const keys = new Map();
      for (const jwk of parsed.keys) {
        if (jwk?.kty !== 'RSA' || jwk?.use && jwk.use !== 'sig' || jwk?.alg && jwk.alg !== 'RS256' || typeof jwk.kid !== 'string') continue;
        try { keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* ignore malformed public keys */ }
      }
      if (!keys.size) throw new Error('no_usable_jwks_keys');
      cached = keys;
      expiresAt = Date.now() + cacheTtlMs;
      return keys;
    })().finally(() => { pending = null; });
    return pending;
  }

  return async request => {
    const token = bearer(request);
    if (!token) return null;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const [encodedHeader, encodedPayload, encodedSignature] = parts;
      const header = decodeJson(encodedHeader);
      if (header.alg !== 'RS256' || header.typ !== 'JWT' || header.crit !== undefined || typeof header.kid !== 'string') return null;
      const payload = decodeJson(encodedPayload);
      const now = clock();
      if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
      if (payload.iss !== issuer || !(payload.aud === audience || Array.isArray(payload.aud) && payload.aud.includes(audience))) return null;
      if (!Number.isFinite(payload.exp) || payload.exp <= now - toleranceSeconds) return null;
      if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || payload.nbf > now + toleranceSeconds)) return null;
      if (payload.iat !== undefined && (!Number.isFinite(payload.iat) || payload.iat > now + toleranceSeconds)) return null;
      let keys = await getKeys();
      let key = keys.get(header.kid);
      if (!key) { keys = await getKeys(true); key = keys.get(header.kid); }
      if (!key) return null;
      const signature = Buffer.from(encodedSignature, 'base64url');
      if (!verifySignature('RSA-SHA256', Buffer.from(`${encodedHeader}.${encodedPayload}`), key, signature)) return null;
      return { id: payload.sub };
    } catch { return null; }
  };
}
