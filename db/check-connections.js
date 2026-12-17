// Connectivity check for the DBA user (db/.env). Prints identity and grants, never the password.
// Usage (from db/): npm run check
const { connect } = require('./lib');

(async () => {
  const conn = await connect();
  try {
    const [[r]] = await conn.query('SELECT 1 AS ok, VERSION() AS version, CURRENT_USER() AS user, DATABASE() AS db');
    console.log(`SELECT 1        -> ${r.ok}`);
    console.log(`server version  -> ${r.version}`);
    console.log(`current user    -> ${r.user}`);
    console.log(`database        -> ${r.db}`);
    const [grants] = await conn.query('SHOW GRANTS');
    console.log('grants:');
    for (const g of grants) console.log(`  ${Object.values(g)[0]}`);
  } finally {
    await conn.end();
  }
})().catch((e) => {
  console.error(`DBA check FAILED: ${e.code || ''} ${e.message}`);
  process.exitCode = 1;
});
