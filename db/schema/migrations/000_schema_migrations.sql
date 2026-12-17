-- 000 · Migration bookkeeping.
-- Records which migration files were applied, with a checksum so an edited file is detected.
-- Applied by db/schema/migrate.js before anything else.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    VARCHAR(100) NOT NULL,
  checksum   CHAR(64)     NOT NULL,
  applied_by VARCHAR(100) NOT NULL,
  applied_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
