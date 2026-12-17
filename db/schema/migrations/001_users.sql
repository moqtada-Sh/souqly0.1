-- 001 · Application accounts (login identities). New table; no existing table is altered.
--
-- role      store_id   customer_id   meaning
-- admin     NULL       NULL          platform operator (all tenants, reports only)
-- merchant  NOT NULL   NULL          staff of one store; the JWT's storeId comes from here
-- customer  NOT NULL   NOT NULL      shopper; linked to the tenant-scoped customers row
--
-- Keys added (all on this new, small table):
--   PRIMARY KEY (id)
--   UNIQUE uq_users_store_email (store_id, email)   tenant-scoped login key (T03 rule 2), used by login
--   UNIQUE uq_users_customer (customer_id)          one login per customers row
--   FK fk_users_store    -> stores(id)
--   FK fk_users_customer -> customers(id)           (uses uq_users_customer as its index)
--   CHECK chk_users_scope                           role ⇔ which ids must be present
--
-- Not enforced by a key, enforced in code (register + seed, inside one transaction):
--   * a customer user's store_id equals customers.store_id. A composite FK would need a new
--     UNIQUE(id, store_id) on the 1.49M-row customers table: that is an index on a measured
--     table, so it waits for T02 (CLAUDE.md rule 1).
--   * admin emails are unique: UNIQUE treats NULL store_id values as distinct. There is one admin.

CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  role          ENUM('customer','merchant','admin') NOT NULL,
  store_id      INT UNSIGNED    NULL,
  customer_id   BIGINT UNSIGNED NULL,
  email         VARCHAR(190)    NOT NULL,
  password_hash VARCHAR(100)    NOT NULL,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_store_email (store_id, email),
  UNIQUE KEY uq_users_customer (customer_id),
  CONSTRAINT fk_users_store    FOREIGN KEY (store_id)    REFERENCES stores (id),
  CONSTRAINT fk_users_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT chk_users_scope CHECK (
       (role = 'admin'    AND store_id IS NULL     AND customer_id IS NULL)
    OR (role = 'merchant' AND store_id IS NOT NULL AND customer_id IS NULL)
    OR (role = 'customer' AND store_id IS NOT NULL AND customer_id IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
