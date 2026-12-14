import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Real environment variables win over the file; the file is optional (tests set env directly).
dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),

  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(13306),
  DB_NAME: z.string().min(1).default('shopdb_full'),
  DB_USER: z.string().min(1).default('souqly_app'),
  DB_PASSWORD: z.string().default(''),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: bool.default(true),
  DB_MAX_EXECUTION_MS: z.coerce.number().int().min(100).max(600_000).default(120_000),

  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('2h'),
  BCRYPT_COST: z.coerce.number().int().min(10).max(12).default(11),

  TX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),
  TX_BACKOFF_BASE_MS: z.coerce.number().int().min(1).max(2000).default(25),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(600),

  DEMO_PASSWORD: z.string().optional(),
});

export type Config = z.infer<typeof EnvSchema>;

function loadConfig(): Config {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // Name the variables only; never echo their values (they may be secrets).
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid backend configuration (check backend/.env):\n${problems}`);
  }
  return Object.freeze(parsed.data);
}

export const config: Config = loadConfig();
