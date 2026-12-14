# T01 — the ten slowest Souqly statements (before any new index)

Server `db102-souqly`, MySQL 8.4.13, buffer pool 4 GB, schema `shopdb_full`.
Measured 2026-12-14 03:08–03:13 (UTC+2): `TRUNCATE performance_schema.events_statements_summary_by_digest`,
then the Souqly workload — 240 statements, 23 statement shapes (store pages, search, orders,
merchant dashboard, admin reports) with real ids sampled from the data — run once from DBeaver.
Ranked by total time (`SUM_TIMER_WAIT`), T01 slide 48. Only the app's statements (tagged with the
`MAX_EXECUTION_TIME` hint) are counted. Whole window: 240 statements, 257.8 s.

| # | Endpoint (statement) | calls | total s | avg ms | p95 ms | rows examined | rows sent | examined / sent | no index | sort rows | tmp |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Recently viewed — `events WHERE store_id, customer_id, event_type='product_view' GROUP BY product_id` | 3 | 82.7 | 27,573.9 | 28,840.3 | 132,000,000 | 24 | 5,500,000 | 3 | 24 | 3 |
| 2 | Session timeline — `events WHERE session_id ORDER BY occurred_at` | 3 | 75.5 | 25,153.5 | 26,302.7 | 131,999,992 | 16 | 8,250,000 | 3 | 16 | 0 |
| 3 | Merchant funnel — `events WHERE store_id AND occurred_at >= GROUP BY event_type` | 3 | 63.6 | 21,186.4 | 23,988.3 | 131,999,976 | 21 | 6,285,713 | 3 | 0 | 3 |
| 4 | Admin daily GMV — `orders WHERE created_at >= GROUP BY DATE(created_at)` | 3 | 11.6 | 3,853.2 | 7,244.4 | 18,000,090 | 90 | 200,001 | 3 | 90 | 3 |
| 5 | Order by number — `orders WHERE store_id AND order_number` | 12 | 11.2 | 935.1 | 4,168.7 | 1,907,727 | 12 | 158,977 | 0 | 0 | 0 |
| 6 | Merchant orders by status — `orders WHERE store_id AND status ORDER BY created_at DESC LIMIT 50` | 9 | 7.8 | 861.4 | 3,981.1 | 1,096,411 | 450 | 2,436 | 0 | 450 | 0 |
| 7 | Dashboard payment mix — `payments JOIN orders WHERE o.store_id AND o.created_at >= GROUP BY provider, status` | 3 | 1.9 | 619.3 | 1,819.7 | 27,033 | 34 | 795 | 0 | 0 | 3 |
| 8 | Dashboard daily sales — `orders WHERE store_id AND created_at >= GROUP BY DATE(created_at)` | 6 | 1.0 | 168.0 | 549.5 | 60,640 | 180 | 337 | 0 | 180 | 6 |
| 9 | Dashboard top products — `orders JOIN order_items JOIN products WHERE o.store_id AND o.created_at >= GROUP BY product` | 3 | 1.0 | 332.8 | 398.1 | 31,673 | 30 | 1,056 | 0 | 30 | 3 |
| 10 | Marketplace search — `products WHERE is_active AND title LIKE '%word%' ORDER BY price LIMIT 24` | 9 | 0.6 | 69.7 | 125.9 | 540,225 | 216 | 2,501 | 9 | 216 | 0 |

Next in the list: dashboard KPIs (6 calls, 0.6 s, 19,400 examined/sent). The 13 other shapes
(store page, product page, login, order items, payment lookup …) run in 0.6–16 ms each.

Note: DBeaver appended `LIMIT 0, 2001000` to statements without a LIMIT of their own (result-fetch
setting). The limit is far above any result size, so plans and times are unchanged; the backend
sends the statements without it.
