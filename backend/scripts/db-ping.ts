// Phase-1 connectivity check: SELECT 1 + server version through the SSH tunnel, as souqly_app.
// Nothing heavier on purpose (CLAUDE.md). Usage: npm run db:ping
import { config } from '../src/config.js';
import { closePool, getPool } from '../src/db/pool.js';
import { DB_PING, type DbPingRow } from '../src/sql/ops.js';

async function main(): Promise<void> {
  console.log(`connecting to ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME} as ${config.DB_USER} ...`);
  const t0 = performance.now();
  const [rows] = await getPool().query<DbPingRow[]>({ sql: DB_PING, timeout: 10_000 });
  const ms = (performance.now() - t0).toFixed(1);
  const r = rows[0];
  if (!r) throw new Error('empty result');
  console.log(`SELECT 1        -> ${String(r.ok)}`);
  console.log(`server version  -> ${String(r.version)}`);
  console.log(`database        -> ${String(r.db)}`);
  console.log(`current user    -> ${String(r.user)}`);
  console.log(`round trip      -> ${ms} ms (includes connect)`);
}

main()
  .catch((err: unknown) => {
    const e = err as { code?: string; message?: string };
    console.error(`DB ping FAILED: ${e.code ?? ''} ${e.message ?? String(err)}`);
    if (e.code === 'ER_ACCESS_DENIED_ERROR') {
      console.error(
        'The tunnel works; the server rejected the credentials: check DB_USER / DB_PASSWORD in backend/.env',
      );
    } else {
      console.error('Is the SSH tunnel open?  ssh -N -L 13306:127.0.0.1:3306 dbadmin@<server>');
    }
    process.exitCode = 1;
  })
  .finally(() => closePool());
