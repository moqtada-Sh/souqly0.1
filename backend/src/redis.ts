import { Redis } from 'ioredis';
import { config } from './config.js';
import { logger } from './lib/logger.js';

// Redis holds carts and sessions only — never cached query results (CLAUDE.md rule 1, until T02 is measured).
let redis: Redis | null = null;

export function getRedis(): Redis {
  if (redis) return redis;
  redis = new Redis(config.REDIS_URL, {
    lazyConnect: false,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  // Log state changes only, not every reconnect attempt.
  let down = false;
  redis.on('error', (err) => {
    if (!down) logger.warn({ err: err.message }, 'redis unavailable (retrying in background)');
    down = true;
  });
  redis.on('ready', () => {
    if (down) logger.info('redis reconnected');
    down = false;
  });
  return redis;
}

export async function closeRedis(): Promise<void> {
  if (!redis) return;
  const r = redis;
  redis = null;
  await r.quit().catch(() => r.disconnect());
}
