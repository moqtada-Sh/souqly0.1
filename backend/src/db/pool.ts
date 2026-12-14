import mysql from 'mysql2/promise';
import client from 'prom-client';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { registry } from '../lib/metrics.js';

// The web app connects ONLY as souqly_app (CLAUDE.md). Created lazily, so tests and
// tooling that never touch the database can import the app without a tunnel.
let pool: mysql.Pool | null = null;

export function getPool(): mysql.Pool {
  if (pool) return pool;
  if (!config.DB_PASSWORD) {
    throw new AppError(503, 'DB_NOT_CONFIGURED', 'Database password is not configured (backend/.env)');
  }
  pool = mysql.createPool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    connectionLimit: config.DB_POOL_SIZE,
    waitForConnections: true,
    queueLimit: 500,
    connectTimeout: 10_000,
    enableKeepAlive: true,
    // Dates come back exactly as stored (no JS Date / local-time shifts) and the session runs in UTC.
    timezone: '+00:00',
    dateStrings: true,
    // Positional `?` placeholders only (the shape of db/t01/queries.js).
    namedPlaceholders: false,
    multipleStatements: false,
    // DECIMAL stays a string (money is never a float). BIGINT is a number while it is
    // safe (< 2^53) and a string beyond that.
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    // caching_sha2_password on a non-TLS link needs the RSA key; the link is the SSH tunnel.
    allowPublicKeyRetrieval: config.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
  });
  pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  logger.info(
    { host: config.DB_HOST, port: config.DB_PORT, db: config.DB_NAME, user: config.DB_USER },
    'mysql pool created',
  );
  return pool;
}

export async function closePool(): Promise<void> {
  if (!pool) return;
  const p = pool;
  pool = null;
  await p.end();
}

export interface PoolStats {
  size: number;
  total: number;
  free: number;
  queued: number;
}

// mysql2 does not expose pool counters publicly; read the internal arrays defensively.
interface PoolInternals {
  _allConnections?: { length: number };
  _freeConnections?: { length: number };
  _connectionQueue?: { length: number };
}

export function poolStats(): PoolStats | null {
  if (!pool) return null;
  const core = (pool as unknown as { pool?: PoolInternals }).pool ?? {};
  return {
    size: config.DB_POOL_SIZE,
    total: core._allConnections?.length ?? 0,
    free: core._freeConnections?.length ?? 0,
    queued: core._connectionQueue?.length ?? 0,
  };
}

new client.Gauge({
  name: 'db_pool_connections',
  help: 'MySQL pool connections by state',
  labelNames: ['state'] as const,
  registers: [registry],
  collect() {
    const s = poolStats();
    this.set({ state: 'total' }, s?.total ?? 0);
    this.set({ state: 'free' }, s?.free ?? 0);
    this.set({ state: 'queued' }, s?.queued ?? 0);
  },
});
