/** Keep certificate verification enabled unless a local caller explicitly disables TLS. */
export function postgresSslOptions(env = process.env, connectionString = env.DATABASE_URL) {
  if (String(env.PGSSLMODE ?? '').trim().toLowerCase() === 'disable') {
    let hostname = '';
    try { hostname = new URL(String(connectionString ?? '')).hostname.toLowerCase(); } catch {}
    if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname)) {
      throw new TypeError('PGSSLMODE=disable is allowed only for a loopback PostgreSQL URL');
    }
    return false;
  }
  return { rejectUnauthorized: true };
}
