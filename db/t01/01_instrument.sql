-- T01 step 1: instrument the server (run as souqly_dba, e.g. in DBeaver "shopdb_full (DBA)")
-- Course T01, "The Workflow on One Slide": performance_schema on, slow log at 0.1 s
-- with log_slow_extra, digests reset before the measurement window.

-- 1. What we start from (screenshot this for the report)
SELECT VERSION() AS version, @@hostname AS host,
       @@performance_schema AS perf_schema,
       @@slow_query_log AS slow_log, @@long_query_time AS long_query_time,
       @@log_slow_extra AS log_slow_extra, @@slow_query_log_file AS slow_log_file,
       @@performance_schema_digests_size AS digests_size,
       @@performance_schema_max_sql_text_length AS max_sql_text,
       ROUND(@@innodb_buffer_pool_size/1024/1024/1024, 2) AS buffer_pool_gb;

-- 2. Slow query log for the measurement window
SET GLOBAL slow_query_log = ON;
SET GLOBAL long_query_time = 0.1;
SET GLOBAL log_slow_extra = ON;

-- 3. Confirm
SELECT @@slow_query_log AS slow_log, @@long_query_time AS long_query_time,
       @@log_slow_extra AS log_slow_extra, @@slow_query_log_file AS slow_log_file;

-- 4. Reset the digests (02_workload.js also does this after sampling ids)
-- TRUNCATE TABLE performance_schema.events_statements_summary_by_digest;

-- 5. Ranking query (T01 slide 48) — 03_collect.js runs it and saves the result.
SELECT REPLACE(LEFT(DIGEST_TEXT, 90), 'SELECT /*+ MAX_EXECUTION_TIME (?) */ ', 'SELECT ') AS query,
       COUNT_STAR AS calls, ROUND(SUM_TIMER_WAIT / 1e12, 2) AS total_s,
       ROUND(AVG_TIMER_WAIT / 1e9, 1) AS avg_ms, ROUND(QUANTILE_95 / 1e9, 1) AS p95_ms,
       SUM_ROWS_EXAMINED AS rows_examined, SUM_ROWS_SENT AS rows_sent,
       ROUND(SUM_ROWS_EXAMINED / GREATEST(SUM_ROWS_SENT, 1)) AS examined_per_sent,
       SUM_NO_INDEX_USED AS no_index, SUM_SORT_ROWS AS sort_rows, SUM_CREATED_TMP_TABLES AS tmp
FROM   performance_schema.events_statements_summary_by_digest
WHERE  SCHEMA_NAME = 'shopdb_full' AND DIGEST_TEXT LIKE '%MAX_EXECUTION_TIME%'
ORDER  BY SUM_TIMER_WAIT DESC LIMIT 10;
