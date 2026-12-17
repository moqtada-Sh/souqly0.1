-- 002 · Per-store order-number sequence (used by the checkout transaction, T04/T05).
--
-- Existing order numbers are 'S' + 3-digit store id + '-' + 8-digit per-store sequence,
-- e.g. S001-00000001 is store 1's first order (checked on samples, all 13 chars long).
-- next_seq = the NEXT number to hand out. Checkout runs, inside its transaction:
--   UPDATE store_order_seq SET next_seq = LAST_INSERT_ID(next_seq) + 1 WHERE store_id = ?;
--   SELECT LAST_INSERT_ID();   -- the number this order gets
-- The UPDATE locks this store's row until COMMIT, so two checkouts can never take the same
-- number, and a rolled-back checkout gives its number back.
--
-- Keys added (new table): PRIMARY KEY (store_id), FK fk_seq_store -> stores(id).

CREATE TABLE IF NOT EXISTS store_order_seq (
  store_id INT UNSIGNED    NOT NULL,
  next_seq BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (store_id),
  CONSTRAINT fk_seq_store FOREIGN KEY (store_id) REFERENCES stores (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Initialise from each store's newest order (highest id). Plan checked with EXPLAIN on 18 Dec:
-- "Covering index skip scan for grouping on orders using fk_orders_store (rows=201)", then one
-- primary-key lookup per store. It does NOT scan the 5.7M orders. Stores with no orders start at 1.
-- INSERT IGNORE: re-running the file never moves an existing sequence backwards.
INSERT IGNORE INTO store_order_seq (store_id, next_seq)
SELECT s.id,
       COALESCE(CAST(SUBSTRING_INDEX(o.order_number, '-', -1) AS UNSIGNED), 0) + 1
FROM stores s
LEFT JOIN (SELECT store_id, MAX(id) AS max_id FROM orders GROUP BY store_id) m ON m.store_id = s.id
LEFT JOIN orders o ON o.id = m.max_id;
