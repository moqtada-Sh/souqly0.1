// Optional check after 002: is every store's sequence dense, i.e. next_seq - 1 = number of orders?
// If yes, the "newest order by id" initialisation is proven right for all 200 stores.
// Cost: one covering scan of the fk_orders_store index (5.7M entries, a few seconds; EXPLAIN on
// 18 Dec: "Covering index scan on orders using fk_orders_store"). Read-only.
//   node schema/verify_order_seq.js
const { connect } = require('../lib');

(async () => {
  const conn = await connect();
  try {
    const t0 = Date.now();
    const [rows] = await conn.query(
      `SELECT q.store_id, q.next_seq, COALESCE(c.n, 0) AS orders
         FROM store_order_seq q
         LEFT JOIN (SELECT store_id, COUNT(*) AS n FROM orders GROUP BY store_id) c ON c.store_id = q.store_id
        ORDER BY q.store_id`,
    );
    const bad = rows.filter((r) => Number(r.next_seq) - 1 !== Number(r.orders));
    console.log(`stores checked: ${rows.length} in ${Date.now() - t0} ms`);
    console.log(`next_seq - 1 = order count for ${rows.length - bad.length} stores`);
    if (bad.length) {
      console.log('MISMATCH (sequence must be at least the count; review before checkout goes live):');
      console.table(bad.slice(0, 20));
      process.exitCode = 1;
    } else console.log('OK: every per-store sequence is dense, numbering continues without gaps or clashes.');
  } finally {
    await conn.end();
  }
})().catch((e) => {
  console.error(`verify FAILED: ${e.code || ''} ${e.message}`);
  process.exitCode = 1;
});
