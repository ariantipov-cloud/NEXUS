/** Atomic fixed-window limiter backed by PostgreSQL; safe across multiple app instances. */
export function createPostgresRateLimiter(db, { limit = 120, windowSeconds = 60, namespace = 'api-v1' } = {}) {
  if (!db || typeof db.query !== 'function') throw new TypeError('PostgreSQL query client required');
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new RangeError('Invalid rate limit');
  if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 86400) throw new RangeError('Invalid rate window');
  if (!/^[a-z0-9-]{1,40}$/.test(namespace)) throw new TypeError('Invalid limiter namespace');
  return async (userId, method, path) => {
    if (typeof userId !== 'string' || !userId || userId.length > 128) return false;
    const bucket = `${namespace}:${method}:${path}`.slice(0, 200);
    const result = await db.query(`INSERT INTO nexus_rate_limits(bucket_key,user_key,window_started_at,request_count)
      VALUES($1,$2,date_trunc('second',now()) - make_interval(secs => (extract(epoch from now())::bigint % $3::bigint)::int),1)
      ON CONFLICT(bucket_key,user_key) DO UPDATE SET
        request_count=CASE WHEN nexus_rate_limits.window_started_at <= now() - make_interval(secs => $3::int) THEN 1 ELSE nexus_rate_limits.request_count+1 END,
        window_started_at=CASE WHEN nexus_rate_limits.window_started_at <= now() - make_interval(secs => $3::int) THEN EXCLUDED.window_started_at ELSE nexus_rate_limits.window_started_at END
      RETURNING request_count`, [bucket, userId, windowSeconds]);
    return Number(result.rows[0]?.request_count ?? limit + 1) <= limit;
  };
}
