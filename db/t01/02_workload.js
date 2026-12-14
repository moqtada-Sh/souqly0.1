// T01 step 2: run the Souqly marketplace traffic mix against shopdb_full.
//
//   node t01/02_workload.js            (sample → TRUNCATE digests → run)
//   node t01/02_workload.js --no-truncate
//
// 1. Samples real ids (stores, products, customers, orders, events) by
//    primary key, BEFORE the digests are reset, so sampling does not show up
//    in the ranking.
// 2. TRUNCATEs performance_schema.events_statements_summary_by_digest
//    (the measurement window starts here).
// 3. Runs every statement in queries.js with literal values (client-side
//    escaping, not server-side prepared statements) so QUERY_SAMPLE_TEXT holds
//    a runnable statement for EXPLAIN ANALYZE.
// 4. Writes client-side latencies to evidence/t01/workload_<stamp>.csv.

const path = require('path');
const { connect, pool, writeCsv, stamp, EVIDENCE_DIR } = require('../lib');
const QUERIES = require('./queries');

const ROUNDS = Number(process.env.T01_ROUNDS || 20);
const CONCURRENCY = Number(process.env.T01_CONCURRENCY || 4);
const SAMPLE = 60;

async function sampleByPk(conn, table, cols, n) {
  const [[{ lo, hi }]] = await conn.query(`SELECT MIN(id) AS lo, MAX(id) AS hi FROM ${table}`);
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = Number(lo) + Math.floor(Math.random() * (Number(hi) - Number(lo) + 1));
    const [rows] = await conn.query(`SELECT ${cols} FROM ${table} WHERE id >= ? ORDER BY id LIMIT 1`, [r]);
    if (rows[0]) out.push(rows[0]);
  }
  return out;
}

function daysBefore(ts, days) {
  const d = new Date(ts.replace(' ', 'T') + 'Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function buildSamples(conn) {
  console.log('Sampling real ids by primary key …');
  const [stores] = await conn.query('SELECT id, slug FROM stores');
  const products = await sampleByPk(conn, 'products', 'id, store_id, category, title', SAMPLE);
  const customers = await sampleByPk(conn, 'customers', 'id, store_id, email', SAMPLE);
  const orders = await sampleByPk(conn, 'orders', 'id, store_id, customer_id, order_number', SAMPLE);
  const events = await sampleByPk(conn, 'events', 'id, store_id, customer_id, session_id', SAMPLE);
  const eventsWithCustomer = events.filter(e => e.customer_id !== null);

  // "Now" for the dashboards = the newest row in the data set (by PK, cheap).
  const [[lastOrder]] = await conn.query('SELECT created_at FROM orders ORDER BY id DESC LIMIT 1');
  const [[lastEvent]] = await conn.query('SELECT occurred_at FROM events ORDER BY id DESC LIMIT 1');

  const words = [...new Set(products.flatMap(p => String(p.title).toLowerCase().split(/[^a-z]+/))
    .filter(w => w.length >= 4))].slice(0, 40);

  const s = {
    stores, products, customers, orders, events,
    eventsWithCustomer: eventsWithCustomer.length ? eventsWithCustomer : events,
    words: words.length ? words : ['shirt', 'phone', 'book'],
    since30: daysBefore(lastOrder.created_at, 30),
    eventsSince7: daysBefore(String(lastEvent.occurred_at).slice(0, 19), 7),
  };
  console.log(`  stores=${stores.length} products=${products.length} customers=${customers.length} ` +
              `orders=${orders.length} events=${events.length} words=${s.words.length}`);
  console.log(`  dashboard window: orders since ${s.since30}, events since ${s.eventsSince7}`);
  return s;
}

function buildJobs() {
  const jobs = [];
  for (const q of QUERIES) {
    const n = Math.min(q.perRound * ROUNDS, q.maxCalls ?? Infinity);
    for (let i = 0; i < n; i++) jobs.push(q);
  }
  for (let i = jobs.length - 1; i > 0; i--) {           // shuffle = realistic interleaving
    const j = Math.floor(Math.random() * (i + 1));
    [jobs[i], jobs[j]] = [jobs[j], jobs[i]];
  }
  return jobs;
}

async function main() {
  const noTruncate = process.argv.includes('--no-truncate');
  const conn = await connect();
  const samples = await buildSamples(conn);

  if (!noTruncate) {
    await conn.query('TRUNCATE TABLE performance_schema.events_statements_summary_by_digest');
    console.log('performance_schema digests reset — measurement window starts now.');
  }
  await conn.end();

  const jobs = buildJobs();
  const db = pool(CONCURRENCY);
  const log = [];
  let done = 0;
  const started = Date.now();
  console.log(`Running ${jobs.length} statements, ${CONCURRENCY} workers, ${ROUNDS} rounds …`);

  async function worker() {
    while (jobs.length) {
      const q = jobs.pop();
      const args = q.args(samples);
      const t0 = process.hrtime.bigint();
      let rows = 0, error = '';
      try {
        const [res] = await db.query(q.sql, args);
        rows = Array.isArray(res) ? res.length : 0;
      } catch (e) {
        error = e.code || e.message;
      }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      log.push({ name: q.name, endpoint: q.endpoint, ms: ms.toFixed(1), rows, error });
      done++;
      if (ms > 1000 || error) console.log(`  slow/err  ${q.name.padEnd(26)} ${ms.toFixed(0).padStart(7)} ms ${error}`);
      if (done % 100 === 0) console.log(`  … ${done} done`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await db.end();

  const file = path.join(EVIDENCE_DIR, 't01', `workload_${stamp()}.csv`);
  writeCsv(file, log);

  // Per-endpoint summary on the console (client side; the ranking uses performance_schema).
  const by = {};
  for (const r of log) (by[r.name] ||= []).push(Number(r.ms));
  console.log('\nendpoint                    calls   avg ms    max ms');
  for (const [name, a] of Object.entries(by).sort((x, y) => sum(y[1]) - sum(x[1]))) {
    console.log(`${name.padEnd(26)} ${String(a.length).padStart(6)} ${(sum(a) / a.length).toFixed(1).padStart(8)} ${Math.max(...a).toFixed(1).padStart(9)}`);
  }
  console.log(`\nFinished in ${((Date.now() - started) / 1000).toFixed(0)} s. Client log: ${file}`);
  console.log('Next: node t01/03_collect.js');
}
const sum = a => a.reduce((x, y) => x + y, 0);

main().catch(e => { console.error(e); process.exit(1); });
