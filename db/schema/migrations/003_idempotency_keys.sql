-- 003 · Idempotency of POST /checkout (T04 rule a).
--
-- Choice: a separate table, NOT an orders.idempotency_key column + UNIQUE(store_id, idempotency_key).
--   1. No change to orders (5.7M rows): a new UNIQUE key there means building an index on a table
--      whose T01 baseline T02 must compare against (CLAUDE.md rule 1), and an online ALTER on the
--      shared server.
--   2. It records who sent the key and a hash of the request, so the same key re-sent with a
--      different cart is detected (409 IDEMPOTENCY_KEY_REUSED) instead of silently returning
--      another order.
--   3. Old keys can be purged on their own (e.g. older than 7 days) without touching orders.
-- The row is inserted in the SAME transaction as the order: if checkout rolls back (out of stock,
-- payment failure) the key is not stored and the client may retry with it.
-- order_id instead of a JSON list: one checkout creates exactly one order (the cart is per store),
-- and a real column can carry a foreign key.
--
-- Keys added (new table): PRIMARY KEY (store_id, idem_key), FK -> stores, users, orders
-- (InnoDB adds an index for fk_idem_user and fk_idem_order on this table only).

CREATE TABLE IF NOT EXISTS idempotency_keys (
  store_id     INT UNSIGNED    NOT NULL,
  idem_key     VARCHAR(64)     NOT NULL,
  user_id      BIGINT UNSIGNED NOT NULL,
  request_hash CHAR(64)        NOT NULL COMMENT 'sha256 of the canonical checkout request',
  order_id     BIGINT UNSIGNED NOT NULL,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (store_id, idem_key),
  CONSTRAINT fk_idem_store FOREIGN KEY (store_id) REFERENCES stores (id),
  CONSTRAINT fk_idem_user  FOREIGN KEY (user_id)  REFERENCES users (id),
  CONSTRAINT fk_idem_order FOREIGN KEY (order_id) REFERENCES orders (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
