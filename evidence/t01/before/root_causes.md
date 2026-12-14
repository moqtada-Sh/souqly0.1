# T01 — root causes of the ten slowest Souqly statements (before)

Plans: `explain/qNN_*.txt` (EXPLAIN ANALYZE of the sample statement of each digest).
Read with the six questions of T01 slide 33: (1) table read in full? (2) which index, how much of it?
(3) rows examined per row returned? (4) sort / temporary table, and its input? (5) join order?
(6) estimate vs actual?

| # | Statement | Plan reading (six questions) | Root cause | Planned fix (T02) |
|---|---|---|---|---|
| 1 | Recently viewed (`events` by store, customer, event_type) | (1) **Table scan on events, 44e6 rows**; (2) no index; (3) 44M read → 6 rows; (4) temp table for GROUP BY on 6 rows; (6) estimate 59,386 vs actual 6 | **Missing index** on `events`: it has only the PK, so every tenant query reads all 44M rows (30.4 s) | `events (store_id, customer_id, event_type, occurred_at, product_id)`, covering |
| 2 | Session timeline (`events WHERE session_id ORDER BY occurred_at`) | (1) **Table scan on events, 44e6 rows**; (2) no index; (3) 44M → 5; (4) sort of 5 rows; (6) estimate 41.6e6 vs actual 5 | **Missing index**, and the statement has **no tenant predicate** (T03 rule 4) | Add `store_id = ?` to the statement; index `events (store_id, session_id, occurred_at)` |
| 3 | Merchant funnel (`events` by store, last 7 days, GROUP BY event_type) | (1) **Table scan on events, 44e6 rows**; (3) 44M → 2,737 matching → 7 groups; (4) temp table | **Missing index** on `(store_id, occurred_at)`; the date range cannot prune anything | `events (store_id, occurred_at, event_type)`, covering; T06: RANGE partitions on `occurred_at` |
| 4 | Admin daily GMV (`orders`, all tenants, last 30 days) | (1) **Table scan on orders, 6e6 rows**; (3) 6M → 315,166 matching → 30 days; (4) temp table + sort | **No index on `created_at`**: a platform report filters on date only | `orders (created_at, total)`, covering (T03: platform-wide report index); or a daily summary table |
| 5 | Order by number (`orders WHERE store_id AND order_number`) | (2) `fk_orders_store` (store_id only); (3) 9,404 rows read → 1 (sample); workload average 158,977 per call, p95 4.2 s | **Index covers only `store_id`**: `order_number` is filtered row by row; big stores pay most (tenant skew) | `UNIQUE (store_id, order_number)`: tenant-scoped candidate key (T03 rule 2) |
| 6 | Merchant orders by status, newest 50 | (2) `fk_orders_store`; (3) 35,050 read → 3,001 match → 50 returned; (4) **filesort** of 3,001 rows for top-50; (6) estimate 62,060 vs 35,050 | **Wrong column order**: index has only `store_id`, so `status` is filtered and `created_at` sorted afterwards | `orders (store_id, status, created_at)`: equalities first, then the sort column (T01 slide 26, example 2) |
| 7 | Dashboard payment mix (`payments ⋈ orders`, store, last 30 days) | (2) `fk_orders_store` then `fk_payments_order`; (3) 1,563 orders read → 90 in range; (5) orders first is right; inner lookups 0.52 ms each (random reads) | **Date not in the orders index**: every order of the store is read to keep the last 30 days | `orders (store_id, created_at)` |
| 8 | Dashboard daily sales (`orders`, store, last 30 days, GROUP BY day) | (2) `fk_orders_store`; (3) 32,876 read → 1,755 in range → 30 days; (4) temp table + sort | **Date not in the index**, and `total` must be read from the row | `orders (store_id, created_at, total)`, covering |
| 9 | Dashboard top products (`orders ⋈ order_items ⋈ products`) | (2) `fk_orders_store`; (3) 9,102 read → 489 in range; (5) order → items → product is right; 489 random lookups into `order_items` (0.49 ms each) ≈ 240 ms | **Date not in the orders index**, plus random I/O into a 13M-row table | `orders (store_id, created_at)`; then `order_items (order_id, product_id, quantity, line_total)` covering |
| 10 | Marketplace search (`title LIKE '%word%'`) | (1) **Table scan on products, 60,001 rows**; (3) 60K → 3,833 → 24; (4) sort for top-24 by price | **Unsargable predicate**: a leading `%` cannot use a B-tree index | `FULLTEXT (title)` with `MATCH … AGAINST`; Elasticsearch (bonus) |

## What the ranking says
- **The `events` table (44M rows, PK only) is 86 % of the measured time**: ranks 1–3 = 221.8 s of 257.8 s.
  Three statements, nine calls, each one a full table scan of 44M rows for 5–2,737 rows.
- **On `orders` every tenant query uses `fk_orders_store (store_id)` only.** The second filter
  (order_number, status, created_at) is applied row by row, so the cost grows with the store's size:
  tenant skew makes the big stores' pages slow (rank 5: p95 4.2 s for a single-order lookup).
- **Estimates are far off where there is no index** (rank 1: 59,386 estimated vs 6 actual; rank 2:
  41.6M vs 5): the optimizer has no statistics on those columns.
- Fast already (0.6–16 ms): store page, product page, login (UNIQUE store_id+email), order items,
  payment lookup — they hit a PK or a tenant-scoped unique key.
