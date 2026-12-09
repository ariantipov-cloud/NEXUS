const SSL_QUERY_PARAMETERS = ['sslmode', 'ssl', 'uselibpqcompat', 'sslnegotiation'];
const SSL_CERT_PARAMETERS = ['sslcert', 'sslkey', 'sslrootcert'];
const SUPPORTED_SSL_MODES = new Set(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full', 'no-verify']);

function parseUrl(connectionString) {
  try { return new URL(String(connectionString ?? '')); } catch { return null; }
}

function isLoopback(hostname) {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname);
}

function requestedSslMode(env, url) {
  const envMode = String(env.PGSSLMODE ?? '').trim().toLowerCase();
  const urlMode = String(url?.searchParams.get('sslmode') ?? '').trim().toLowerCase();
  const urlSsl = String(url?.searchParams.get('ssl') ?? '').trim().toLowerCase();
  if (envMode && urlMode && envMode !== urlMode) throw new TypeError('Conflicting PostgreSQL SSL modes');
  const mode = envMode || urlMode;
  if (mode && !SUPPORTED_SSL_MODES.has(mode)) throw new TypeError('Unsupported PostgreSQL SSL mode');
  const urlDisablesTls = ['0', 'false'].includes(urlSsl);
  if (urlDisablesTls && mode && mode !== 'disable') throw new TypeError('Conflicting PostgreSQL SSL modes');
  return { mode, disablesTls: mode === 'disable' || urlDisablesTls };
}

/** Keep certificate verification enabled unless a narrowly scoped local/staging rule applies. */
export function postgresSslOptions(env = process.env, connectionString = env.DATABASE_URL) {
  const url = parseUrl(connectionString);
  const hostname = url?.hostname.toLowerCase() ?? '';
  const { disablesTls } = requestedSslMode(env, url);

  if (disablesTls) {
    if (!isLoopback(hostname)) {
      throw new TypeError('PostgreSQL TLS may be disabled only for a loopback URL');
    }
    return false;
  }

  const stagingRailwayPrivateHost =
    String(env.RAILWAY_ENVIRONMENT_NAME ?? '').trim().toLowerCase() === 'staging' &&
    String(env.NEXUS_DATABASE_TLS_MODE ?? '').trim().toLowerCase() === 'railway-staging-private' &&
    hostname.endsWith('.railway.internal') &&
    hostname.length > '.railway.internal'.length;

  // Railway's private PostgreSQL endpoint uses TLS, but its certificate chain is
  // not trusted by node-postgres in this deployment. Limit the verification bypass
  // to an explicit staging opt-in and Railway's private DNS suffix only.
  if (stagingRailwayPrivateHost) return { rejectUnauthorized: false };

  return { rejectUnauthorized: true };
}

/**
 * Build node-postgres options without allowing URL sslmode/ssl parameters to
 * override the explicit TLS policy. Keep certificate file parameters intact;
 * node-postgres can still load those and certificate validation remains enabled.
 */
export function postgresPoolOptions(env = process.env, connectionString = env.DATABASE_URL) {
  const url = parseUrl(connectionString);
  if (!url) return { connectionString, ssl: postgresSslOptions(env, connectionString) };

  const hasCertificateParameters = SSL_CERT_PARAMETERS.some((key) => url.searchParams.has(key));
  const ssl = postgresSslOptions(env, connectionString);
  if (hasCertificateParameters && ssl && ssl.rejectUnauthorized === false) {
    throw new TypeError('Railway staging TLS bypass cannot be combined with PostgreSQL certificate parameters');
  }

  for (const key of SSL_QUERY_PARAMETERS) url.searchParams.delete(key);
  return { connectionString: url.toString(), ssl };
}
