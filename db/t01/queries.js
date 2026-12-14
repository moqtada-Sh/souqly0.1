// The SQL that each Souqly endpoint runs. The backend must reuse these exact
// statements, so the T01 baseline measured here is the app's real workload.
//
// perRound : how many times the statement runs in one round of traffic
// maxCalls : hard cap for the whole run (keeps full-scan queries affordable)
// args(s)  : builds the parameters from the sample pool `s` (see 02_workload.js)
//
// Every statement carries the tenant predicate (store_id) except the
// platform-admin reports, which are global on purpose (T03, Rule 4).

const H = '/*+ MAX_EXECUTION_TIME(120000) */';
const pick = (a) => a[Math.floor(Math.random() * a.length)];

module.exports = [
  // ---------------- Shopper ----------------
  {
    name: 'store_page', endpoint: 'GET /stores/:slug', perRound: 10,
    sql: `SELECT ${H} id, tenant_id, name, slug, currency FROM stores WHERE slug = ?`,
    args: s => [pick(s.stores).slug],
  },
  {
    name: 'store_products', endpoint: 'GET /stores/:slug/products?page=', perRound: 10,
    sql: `SELECT ${H} id, sku, title, category, price, stock_qty FROM products WHERE store_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 24 OFFSET ?`,
    args: s => [pick(s.products).store_id, pick([0, 0, 24, 48])],
  },
  {
    name: 'category_products', endpoint: 'GET /stores/:slug/products?category=', perRound: 6,
    sql: `SELECT ${H} id, sku, title, price, stock_qty FROM products WHERE store_id = ? AND is_active = 1 AND category = ? ORDER BY price LIMIT 24`,
    args: s => { const p = pick(s.products); return [p.store_id, p.category]; },
  },
  {
    name: 'product_detail', endpoint: 'GET /products/:id', perRound: 10,
    sql: `SELECT ${H} p.id, p.sku, p.title, p.category, p.price, p.stock_qty, s.name AS store_name, s.slug FROM products p JOIN stores s ON s.id = p.store_id WHERE p.store_id = ? AND p.id = ?`,
    args: s => { const p = pick(s.products); return [p.store_id, p.id]; },
  },
  {
    name: 'search_in_store', endpoint: 'GET /stores/:slug/search?q=', perRound: 5,
    sql: `SELECT ${H} id, title, price FROM products WHERE store_id = ? AND is_active = 1 AND title LIKE ? ORDER BY title LIMIT 24`,
    args: s => [pick(s.products).store_id, `%${pick(s.words)}%`],
  },
  {
    name: 'search_marketplace', endpoint: 'GET /search?q=', perRound: 3,
    sql: `SELECT ${H} id, store_id, title, price FROM products WHERE is_active = 1 AND title LIKE ? ORDER BY price LIMIT 24`,
    args: s => [`%${pick(s.words)}%`],
  },
  {
    name: 'customer_login', endpoint: 'POST /auth/login', perRound: 4,
    sql: `SELECT ${H} id, first_name, last_name FROM customers WHERE store_id = ? AND email = ?`,
    args: s => { const c = pick(s.customers); return [c.store_id, c.email]; },
  },
  {
    name: 'order_history', endpoint: 'GET /me/orders', perRound: 4,
    sql: `SELECT ${H} id, order_number, status, total, created_at FROM orders WHERE store_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 20`,
    args: s => { const o = pick(s.orders); return [o.store_id, o.customer_id]; },
  },
  {
    name: 'order_by_number', endpoint: 'GET /me/orders/:number', perRound: 4,
    sql: `SELECT ${H} id, store_id, status, subtotal, shipping_fee, discount, total, created_at FROM orders WHERE store_id = ? AND order_number = ?`,
    args: s => { const o = pick(s.orders); return [o.store_id, o.order_number]; },
  },
  {
    name: 'order_items', endpoint: 'GET /me/orders/:number (items)', perRound: 4,
    sql: `SELECT ${H} oi.product_id, p.title, oi.quantity, oi.unit_price, oi.line_total FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`,
    args: s => [pick(s.orders).id],
  },
  {
    name: 'order_payment', endpoint: 'GET /me/orders/:number (payment)', perRound: 4,
    sql: `SELECT ${H} provider, status, amount, currency, created_at FROM payments WHERE order_id = ?`,
    args: s => [pick(s.orders).id],
  },
  {
    name: 'recently_viewed', endpoint: 'GET /me/recently-viewed', perRound: 1, maxCalls: 4,
    sql: `SELECT ${H} product_id, MAX(occurred_at) AS last_seen FROM events WHERE store_id = ? AND customer_id = ? AND event_type = 'product_view' GROUP BY product_id ORDER BY last_seen DESC LIMIT 10`,
    args: s => { const e = pick(s.eventsWithCustomer); return [e.store_id, e.customer_id]; },
  },
  {
    name: 'session_events', endpoint: 'GET /me/session (cart recovery)', perRound: 1, maxCalls: 4,
    sql: `SELECT ${H} id, event_type, product_id, occurred_at FROM events WHERE session_id = ? ORDER BY occurred_at`,
    args: s => [pick(s.events).session_id],
  },

  // ---------------- Merchant (own store only) ----------------
  {
    name: 'merchant_orders_by_status', endpoint: 'GET /merchant/orders?status=', perRound: 3,
    sql: `SELECT ${H} id, order_number, customer_id, status, total, created_at FROM orders WHERE store_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50`,
    args: s => [pick(s.stores).id, pick(['pending', 'paid', 'fulfilled', 'shipped', 'delivered'])],
  },
  {
    name: 'dash_kpis', endpoint: 'GET /merchant/dashboard (KPIs)', perRound: 2,
    sql: `SELECT ${H} COUNT(*) AS orders, SUM(total) AS revenue, AVG(total) AS aov FROM orders WHERE store_id = ? AND created_at >= ? AND status NOT IN ('cancelled', 'refunded')`,
    args: s => [pick(s.stores).id, s.since30],
  },
  {
    name: 'dash_daily_sales', endpoint: 'GET /merchant/dashboard (chart)', perRound: 2,
    sql: `SELECT ${H} DATE(created_at) AS d, COUNT(*) AS orders, SUM(total) AS revenue FROM orders WHERE store_id = ? AND created_at >= ? GROUP BY d ORDER BY d`,
    args: s => [pick(s.stores).id, s.since30],
  },
  {
    name: 'dash_top_products', endpoint: 'GET /merchant/dashboard (top products)', perRound: 1,
    sql: `SELECT ${H} oi.product_id, p.title, SUM(oi.quantity) AS units, SUM(oi.line_total) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id WHERE o.store_id = ? AND o.created_at >= ? GROUP BY oi.product_id, p.title ORDER BY revenue DESC LIMIT 10`,
    args: s => [pick(s.stores).id, s.since30],
  },
  {
    name: 'dash_payment_mix', endpoint: 'GET /merchant/dashboard (payments)', perRound: 1,
    sql: `SELECT ${H} p.provider, p.status, COUNT(*) AS n, SUM(p.amount) AS amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.store_id = ? AND o.created_at >= ? GROUP BY p.provider, p.status`,
    args: s => [pick(s.stores).id, s.since30],
  },
  {
    name: 'dash_low_stock', endpoint: 'GET /merchant/inventory?low=1', perRound: 1,
    sql: `SELECT ${H} id, sku, title, stock_qty FROM products WHERE store_id = ? AND is_active = 1 AND stock_qty < 10 ORDER BY stock_qty LIMIT 50`,
    args: s => [pick(s.stores).id],
  },
  {
    name: 'merchant_customers', endpoint: 'GET /merchant/customers', perRound: 1,
    sql: `SELECT ${H} id, email, first_name, last_name, city, created_at FROM customers WHERE store_id = ? ORDER BY created_at DESC LIMIT 50`,
    args: s => [pick(s.stores).id],
  },
  {
    name: 'dash_funnel', endpoint: 'GET /merchant/dashboard (funnel)', perRound: 1, maxCalls: 4,
    sql: `SELECT ${H} event_type, COUNT(*) AS n FROM events WHERE store_id = ? AND occurred_at >= ? GROUP BY event_type`,
    args: s => [pick(s.stores).id, s.eventsSince7],
  },

  // ---------------- Platform admin (all tenants) ----------------
  {
    name: 'admin_daily_gmv', endpoint: 'GET /admin/reports/daily', perRound: 1, maxCalls: 6,
    sql: `SELECT ${H} DATE(created_at) AS d, COUNT(*) AS orders, SUM(total) AS gmv FROM orders WHERE created_at >= ? GROUP BY d ORDER BY d`,
    args: s => [s.since30],
  },
  {
    name: 'admin_tenants', endpoint: 'GET /admin/tenants', perRound: 1, maxCalls: 6,
    sql: `SELECT ${H} t.id, t.name, t.plan, COUNT(s.id) AS stores FROM tenants t LEFT JOIN stores s ON s.tenant_id = t.id GROUP BY t.id, t.name, t.plan ORDER BY t.id`,
    args: () => [],
  },
];
