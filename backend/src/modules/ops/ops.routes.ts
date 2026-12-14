import { Router } from 'express';
import { config } from '../../config.js';
import { getPool, poolStats } from '../../db/pool.js';
import { ah } from '../../lib/asyncHandler.js';
import { registry } from '../../lib/metrics.js';
import { getRedis } from '../../redis.js';
import { DB_PING, type DbPingRow } from '../../sql/ops.js';

const startedAt = Date.now();
const PROBE_TIMEOUT_MS = 3000;

function failure(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  return typeof e?.code === 'string' ? e.code : typeof e?.message === 'string' ? e.message : 'unknown';
}

export const opsRouter = Router();

/** Process liveness: no dependencies touched. */
opsRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'souqly-api',
    env: config.NODE_ENV,
    uptimeS: Math.round((Date.now() - startedAt) / 1000),
    pid: process.pid,
    node: process.version,
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
  });
});

/** Database readiness: SELECT 1 through the pool, server version, pool counters, replica placeholder. */
opsRouter.get(
  '/health/db',
  ah(async (req, res) => {
    const replication = { configured: false, lagSeconds: null, note: 'no replica yet (T08 bonus)' };
    const t0 = performance.now();
    try {
      const [rows] = await getPool().query<DbPingRow[]>({ sql: DB_PING, timeout: PROBE_TIMEOUT_MS });
      const row = rows[0];
      res.json({
        status: 'ok',
        db: {
          latencyMs: Math.round((performance.now() - t0) * 10) / 10,
          version: row?.version,
          database: row?.db,
          user: row?.user,
        },
        replication,
        pool: poolStats(),
      });
    } catch (err) {
      req.log.warn({ reason: failure(err) }, 'db health check failed');
      res.status(503).json({ status: 'down', reason: failure(err), replication, pool: poolStats() });
    }
  }),
);

/** Redis readiness (cart + sessions). */
opsRouter.get(
  '/health/redis',
  ah(async (req, res) => {
    const t0 = performance.now();
    try {
      const pong = await Promise.race([
        getRedis().ping(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), PROBE_TIMEOUT_MS)),
      ]);
      res.json({ status: 'ok', reply: pong, latencyMs: Math.round((performance.now() - t0) * 10) / 10 });
    } catch (err) {
      req.log.warn({ reason: failure(err) }, 'redis health check failed');
      res.status(503).json({ status: 'down', reason: failure(err) });
    }
  }),
);

/** Prometheus scrape endpoint (T09). */
opsRouter.get(
  '/metrics',
  ah(async (_req, res) => {
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  }),
);
