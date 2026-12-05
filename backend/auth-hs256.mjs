import { createHmac, timingSafeEqual } from 'node:crypto';

const b64url = value => Buffer.from(value).toString('base64url');
const decodePart = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid_token');
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
};

/** Strict HS256 bearer-token verifier. Configure a high-entropy secret outside source control. */
export function createHs256Authenticator({ secret, issuer, audience, clock = () => Math.floor(Date.now() / 1000), toleranceSeconds = 30 }) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new TypeError('NEXUS_AUTH_SECRET must contain at least 32 bytes');
  if (!issuer || !audience) throw new TypeError('JWT issuer and audience are required');
  return async request => {
    const header = request.headers.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(header);
    if (!match) return null;
    try {
      const parts = match[1].split('.');
      if (parts.length !== 3) return null;
      const [encodedHeader, encodedPayload, signature] = parts;
      const h = decodePart(encodedHeader);
      if (h.alg !== 'HS256' || h.typ !== 'JWT' || h.crit !== undefined) return null;
      const expected = createHmac('sha256', secret).update(`${encodedHeader}.${encodedPayload}`).digest();
      const supplied = Buffer.from(signature, 'base64url');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
      const p = decodePart(encodedPayload), now = clock();
      if (typeof p.sub !== 'string' || !p.sub || p.sub.length > 128) return null;
      if (p.iss !== issuer || !(p.aud === audience || (Array.isArray(p.aud) && p.aud.includes(audience)))) return null;
      if (!Number.isFinite(p.exp) || p.exp <= now - toleranceSeconds) return null;
      if (p.nbf !== undefined && (!Number.isFinite(p.nbf) || p.nbf > now + toleranceSeconds)) return null;
      return { id: p.sub };
    } catch { return null; }
  };
}

// Test/helper utility for internal integration tests only. Never expose signing to clients.
export function signHs256ForTest(payload, secret, header = { alg: 'HS256', typ: 'JWT' }) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
