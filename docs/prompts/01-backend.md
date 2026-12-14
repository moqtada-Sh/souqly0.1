# Task: build the complete Souqly backend

Read `CLAUDE.md` first and follow it throughout. Then read, in this order:
`README.md`, `db/t01/README.md`, `db/t01/queries.js`, `evidence/t01/before/top10.md`,
`evidence/t01/before/root_causes.md`. Do not start coding before you have read them.

## 1. What the course requires (from the final-project sheet)
"A working marketplace on a multi-tenant database of about 50M records."
- **Shopper:** browse a store, search products, add to cart, check out, see order history.
- **Merchant:** sign in, manage products and stock, see a sales dashboard **for their own store only**.
- **Tenant isolation:** one store never sees or changes another store's data; **show a failed attempt**.
- **Fast on the full dataset:** store pages and checkout < 1 s; search and dashboards < 2 s; no errors, no dead ends.
- Objectives proven with real commands and numbers: T01 query processing, T02 indexing, T04 transactions,
  T05 concurrency (concurrent workers; a deadlock reproduced, then removed by lock order + retry),
  T06 partitioning, T07 backup/PITR, T09 health dashboard + alerts. Bonus: T08 replica, sharding,
  Elasticsearch, Kibana.
- Repo must hold the app, **all scripts and tests**, and a README with run instructions.

The backend is my part. Teammates build the React frontend against the API contract you write.

## 2. Stack (decided)
- Node.js 20+ · **TypeScript** · Express 4 · `mysql2/promise` (raw SQL, placeholders) · `zod` validation ·
  `jsonwebtoken` + `bcrypt` · `helmet`, `cors`, `express-rate-limit` · `pino` logging ·
  `ioredis` (cart + sessions only) · `prom-client` (`/metrics`) · tests with `vitest` + `supertest`.
- Redis via `ops/docker-compose.yml` (Docker Desktop is installed). The MySQL server is remote (tunnel), not in compose.
- `backend/.env.example` with every variable; `.env` is git-ignored.

## 3. Database facts you must respect
Schema `shopdb_full` (every table has `tenant_id`):
- `tenants(id, name, plan enum basic/pro/enterprise, country_code, created_at)`
- `stores(id, tenant_id, name, slug UNIQUE, currency default USD, created_at)` — FK tenant
- `customers(id, tenant_id, store_id, email, first_name, last_name, phone, city, country_code, created_at)` — UNIQUE(store_id, email)
- `products(id, tenant_id, store_id, sku, title, category, price, stock_qty default 0, is_active default 1, created_at)` — UNIQUE(store_id, sku)
- `orders(id, tenant_id, store_id, customer_id, order_number varchar(24), status enum pending/paid/fulfilled/shipped/delivered/cancelled/refunded,
  channel enum web/mobile/pos/api, currency, subtotal, shipping_fee default 0, discount default 0, total, item_count,
  shipping_city, shipping_country, created_at, updated_at)` — indexes: fk_orders_customer(customer_id), fk_orders_store(store_id)
- `order_items(id, tenant_id, order_id, product_id, quantity, unit_price, line_total)` — fk_items_order, fk_items_product
- `payments(id, tenant_id, order_id, provider enum card/paypal/cod/bank_transfer/wallet, status enum authorized/captured/failed/refunded,
  amount, currency, provider_ref, created_at)` — fk_payments_order
- `events(id, tenant_id, store_id, customer_id NULL, session_id char(32), event_type enum page_view/product_view/search/add_to_cart/
  remove_from_cart/checkout_started/order_placed, product_id NULL, order_id NULL, device enum desktop/mobile/tablet/app,
  country_code, properties JSON, occurred_at datetime(3))` — **PK only**
- Order numbers look like `S112-00002832` (store id + zero-padded sequence).
- Data ends around Sept 2026: "last 30 days" in dashboards means relative to the newest order, not `NOW()`
  (keep a cached "data now" anchor read once by PK: `SELECT created_at FROM orders ORDER BY id DESC LIMIT 1`).
- Many endpoints are slow today (T01: events queries 25–30 s, some orders queries up to 4 s). **That is expected
  before T02. Do not add indexes or caches to fix it.** Keep the `MAX_EXECUTION_TIME` hint so nothing hangs, and make
  the API return a clean 503/timeout JSON if the hint fires.

### New tables (write migrations in `db/schema/migrations/`, show them to me, apply only after I approve)
- `users(id BIGINT PK, role ENUM('customer','merchant','admin'), store_id INT UNSIGNED NULL, customer_id BIGINT UNSIGNED NULL,
  email VARCHAR(190), password_hash VARCHAR(100), created_at)` with `UNIQUE(store_id, email)` (tenant-scoped key; admin has
  store_id NULL) and FKs to stores/customers.
- `store_order_seq(store_id PK, next_seq BIGINT)` — per-store order-number sequence, initialised from the current max per store.
- `idempotency_keys(store_id, idem_key VARCHAR(64), order_ids JSON, created_at, PRIMARY KEY(store_id, idem_key))` — or an
  `orders.idempotency_key` column + UNIQUE(store_id, idempotency_key); pick one and justify it.
- These are new small tables/keys required for correctness, not T02 performance indexes. List every key you add in the report.
- A seed script (`db/schema/seed_users.ts`): 1 admin, 1 merchant per store (200), and ~50 demo customers linked to existing
  `customers` rows across a few stores. Known demo password from `.env`, never hard-coded in git. Print the demo logins to a
  local git-ignored file `backend/demo-logins.local.md`.

## 4. Architecture
```
backend/
  src/
    app.ts · server.ts · config.ts (zod-validated env)
    db/pool.ts            mysql2 pool, souqly_app, timezone '+00:00', dateStrings, namedPlaceholders off
    db/tx.ts              withTransaction(fn, {isolation, retries}) — BEGIN/COMMIT/ROLLBACK, retry on 1213 & 1205 with
                          jittered backoff, max attempts from config, logs every retry (T05 evidence)
    sql/                  one file per domain exporting the SQL strings (copied from db/t01/queries.js where they exist)
    middleware/auth.ts    JWT verify → req.user {id, role, storeId, customerId}
    middleware/tenant.ts  requireRole(...), tenantScope(): sets req.storeId ONLY from the token
    middleware/timing.ts  per-request latency → pino + prom-client histogram (route, method, status)
    middleware/errors.ts  one JSON error shape {error:{code,message,requestId}}; maps MySQL 3024 (max exec time) → 503
    modules/
      auth/      POST /api/auth/login, POST /api/auth/register (customer of a store), GET /api/auth/me
      catalog/   public storefront
      cart/      Redis cart, per user + store
      checkout/  the T04 transaction
      orders/    shopper order history/detail
      merchant/  products, stock, orders, dashboard (own store only)
      admin/     tenants, stores, platform reports
      ops/       /health, /health/db, /metrics
  tests/
  scripts/      load test, concurrency/deadlock tests, isolation proof
```
Pagination: keyset (`WHERE (created_at, id) < (?, ?)`) for long lists; never `OFFSET` deeper than a few pages
(store product list may keep the `LIMIT 24 OFFSET ?` shape from queries.js for pages 1–3).

## 5. Endpoints (REST, JSON, prefix /api)
Public / shopper:
- `GET /stores` (list with pagination) · `GET /stores/:slug` (store_page)
- `GET /stores/:slug/products?page&category&sort` (store_products / category_products)
- `GET /stores/:slug/products/:id` (product_detail) · `GET /stores/:slug/search?q=` (search_in_store)
- `GET /search?q=` (search_marketplace, all stores — public catalog data only)
- Cart (auth customer): `GET /cart`, `POST /cart/items`, `PATCH /cart/items/:productId`, `DELETE /cart/items/:productId`.
  Cart is per store (a customer belongs to one store in this schema: customers are tenant-scoped). Validate price/stock at
  checkout, not at add time. Write `add_to_cart` / `remove_from_cart` events (single-row inserts).
- `POST /checkout` (header `Idempotency-Key` required) → creates the order (see §6).
- `GET /me/orders?cursor=` (order_history) · `GET /me/orders/:orderNumber` (order_by_number + order_items + order_payment)
- `GET /me/recently-viewed` (recently_viewed) · session timeline only if needed — and it **must** include `store_id`
  (the T01 statement lacked it; fix the statement and update queries.js).
Merchant (role merchant, store from token):
- `GET/POST /merchant/products`, `PATCH /merchant/products/:id` (title, price, category, is_active),
  `PATCH /merchant/products/:id/stock` (atomic `UPDATE … SET stock_qty = stock_qty + ? WHERE id=? AND store_id=? AND stock_qty + ? >= 0`)
- `GET /merchant/orders?status&cursor` (merchant_orders_by_status) · `PATCH /merchant/orders/:id/status` (allowed transitions only:
  pending→paid→fulfilled→shipped→delivered; pending/paid→cancelled; paid/fulfilled/shipped/delivered→refunded; refunds also mark
  the payment refunded and restock — one transaction)
- `GET /merchant/dashboard` → KPIs, daily sales, top products, payment mix, low stock, funnel (each block from its queries.js statement;
  run them in parallel; return per-block timing in the response for the video)
- `GET /merchant/customers`
Admin: `GET /admin/tenants`, `GET /admin/stores`, `GET /admin/reports/daily` (admin_daily_gmv).
Ops: `GET /health` (process), `GET /health/db` (SELECT 1 + replication lag placeholder + pool stats), `GET /metrics`.

Every merchant/shopper statement filters by the token's store. A resource from another store returns **404** (don't leak
existence) and is logged as `tenant_violation_attempt` with user, store, target — this log line is the "failed attempt" evidence.

## 6. Checkout — the T04 transaction (most important piece)
Rules (write them in `docs/transactions.md` too):
1. Input: cart lines (product_id, qty) for the customer's store + shipping + payment provider + Idempotency-Key.
2. One transaction, isolation **READ COMMITTED** (justify in docs; we lock what we change):
   a. idempotency: if the key exists for this store → return the stored order (no second order).
   b. `SELECT id, price, stock_qty, is_active FROM products WHERE store_id=? AND id IN (…) ORDER BY id FOR UPDATE`
      — **always lock in ascending product id order** (this is the deadlock fix for T05).
   c. validate: all products exist, active, belong to the store, enough stock → else ROLLBACK with 409 and which line failed.
   d. `UPDATE store_order_seq SET next_seq = LAST_INSERT_ID(next_seq + 1) WHERE store_id=?` → order_number `S{store}-{seq:08}`.
   e. insert `orders` (status `paid` if provider is card/paypal/wallet and the simulated payment succeeds, `pending` for cod/bank_transfer),
      `order_items` (multi-row insert), `payments` (authorized/captured or failed), decrement stock, insert `order_placed` event,
      store the idempotency record.
   f. COMMIT. Totals are computed server-side from locked prices: subtotal = Σ qty×price, total = subtotal + shipping − discount,
      item_count = Σ qty. Money in DECIMAL, never floats (use integer cents in JS or a decimal lib).
3. Retry the whole transaction on 1213 (deadlock) and 1205 (lock wait timeout) up to N times with jittered backoff; never retry
   after COMMIT. Log attempt numbers.
4. A simulated payment failure rolls back everything (no order, no stock change) — show it in a test.

## 7. Evidence scripts and tests (these earn the marks — make them easy to run live)
- `backend/scripts/isolation-proof.ts`: logs in as merchant of store A, tries to read/update a product and an order of store B
  → prints the 404s and the `tenant_violation_attempt` log lines. Save output to `evidence/tenant-isolation/`.
- `db/t05/concurrency-stock.ts`: N workers (default 50) buy the last K units of the same product concurrently → prove exactly K
  succeed, stock never < 0, no duplicate order numbers. Output to `evidence/t05/`.
- `db/t05/deadlock-repro.ts`: two transactions locking products [A,B] and [B,A] **without** sorting → reproduce ERROR 1213, capture
  `SHOW ENGINE INNODB STATUS` LATEST DETECTED DEADLOCK section (needs souqly_dba, read from db/.env); then the same with sorted
  lock order + retry → 0 deadlocks / all succeed. Print a before/after table. Output to `evidence/t05/`.
- `backend/scripts/load-test.ts` (autocannon or k6): the traffic mix of `db/t01/queries.js` against the real API, reporting p50/p95
  per endpoint and checking the targets (store pages/checkout < 1 s, search/dashboards < 2 s). Output to `evidence/perf/`.
- `vitest` tests: auth, tenant middleware (store comes from token, path/query tampering ignored), cart, checkout rules
  (happy path, out of stock, inactive product, idempotent replay, payment failure rollback), merchant status transitions.
  Tests that hit the real server must only touch a clearly marked demo store or run inside a transaction that rolls back; never
  leave test data behind.
- Every script: one command, prints numbers, writes a timestamped file under `evidence/`.

## 8. Docs to produce
- `docs/api.md`: full API contract for the frontend team (every endpoint, auth, request/response JSON examples, error codes).
- `docs/transactions.md`: each transaction, its statements, isolation level, lock order, invariants, retry policy (T04).
- `docs/tenant-isolation.md`: the three layers (JWT → middleware → SQL predicate), the failed-attempt evidence, and the
  recommendation to revoke DDL privileges from `souqly_app` (it currently has CREATE/DROP/ALTER/INDEX — tell me, don't change grants).
- `backend/README.md`: setup on Windows, `.env`, running Redis, `npm run dev`, tests, each evidence script.
- Update the root `README.md` objectives table.

## 9. Order of work (stop and report after each phase; commit after each with a clear message)
0. `git init` at the repo root if missing (no remote yet), `.gitignore` covers node_modules, .env, *.local.md, evidence/**/raw dumps.
1. Skeleton: TS config, config/env, pool, error handling, logging, `/health`, `/health/db`, `/metrics`, docker-compose Redis. Verify the
   tunnel connection with `SELECT 1` and print server version — nothing heavier.
2. Migrations + seed (show me, wait for approval, then apply with the DBA credentials from `db/.env`).
3. Auth + tenant middleware + isolation proof script.
4. Catalog + search + shopper orders (reuse queries.js SQL).
5. Cart (Redis) + checkout transaction + its tests.
6. Merchant module + dashboard + admin reports.
7. T05 scripts (concurrency + deadlock), load test, docs.
8. Final pass: `npm run lint`, `npm test`, type-check clean; README complete; list known slow endpoints (expected until T02) with their
   T01 numbers.

## 10. Quality bar
- Strict TypeScript, no `any` without a comment. ESLint + Prettier. Small modules, no copy-paste SQL outside `src/sql/`.
- Input validated with zod at the edge; consistent error JSON; request id on every log line and response.
- No secrets in code or logs. Passwords hashed with bcrypt (cost 10–12). JWT short-lived (e.g. 2 h) with role, storeId, customerId.
- Each phase report (in Arabic): files created, commands to run, test results, and anything that needs my decision.
