# T01 — Query processing: the ten slowest Souqly queries

**Goal (final-project sheet):** "Your ten slowest queries ranked from performance_schema;
EXPLAIN ANALYZE read for each; root cause named."

This is the **before** measurement for T02. Do **not** add any index until it is saved.

## Prerequisites
- SSH tunnel open: `ssh -N -L 13306:127.0.0.1:3306 dbadmin@<server>`
- MySQL user `souqly_dba` on the server (performance_schema SELECT/DROP, SYSTEM_VARIABLES_ADMIN).
- Node 18+, then in `db/`: `npm install` and `cp .env.example .env` (fill `DBA_PASSWORD`).

## Run (from `db/`)
| Step | Command | What it does |
|---|---|---|
| 1 | `t01/01_instrument.sql` in DBeaver (DBA connection) | records the settings, turns on the slow log at 0.1 s |
| 2 | `npm run t01:workload` | samples real ids, **TRUNCATEs the digests**, runs the marketplace traffic mix in `queries.js` |
| 3 | `npm run t01:collect` | ranks by total time, runs EXPLAIN ANALYZE on the top 10, saves the evidence |
| 4 | fill in `root_causes.md` | the six questions + root cause for each plan |

During steps 2–3 nobody else should run queries on `shopdb_full` (the digest table is server-wide).
Only statements carrying the `MAX_EXECUTION_TIME` hint (the app's statements) are ranked, so DBeaver
browsing does not pollute the list.

## Where results are saved
```
evidence/t01/
  workload_<time>.csv            client-side latency of every call
  before_<time>/
    environment.txt              server, settings, table sizes, existing indexes
    top10.csv · top10.md         the ranked list (goes into the report)
    all_app_statements.csv       every statement shape, not only the top 10
    sys_statement_analysis.csv   same window through sys.statement_analysis
    explain/qNN_<name>.txt       EXPLAIN ANALYZE per query (shown in the video)
    root_causes.md               plan reading + root cause + planned fix
```
After the T02 indexes: `npm run t01:collect -- after` writes `after_<time>/` with the same layout,
so the before/after comparison is file to file.

## The backend contract
`queries.js` is the SQL each endpoint runs. The Express backend must use the same statements
(same shape, same `MAX_EXECUTION_TIME` hint) so the ranking reflects the real application.

## DBeaver route (what was run on 14 Dec 2026)
Same measurement without Node, all in DBeaver on the `shopdb_full (DBA)` connection:
1. `01_instrument.sql` (slow log 0.1 s, log_slow_extra).
2. `02_workload_generate.sql` → 240 statements with real ids; copy the `stmt` column into a new script.
3. Put `TRUNCATE TABLE performance_schema.events_statements_summary_by_digest;` on top and run it with
   Alt+X, answering **Yes** to "disable result set fetching" (the server still executes every statement).
4. Ranking query (bottom of `01_instrument.sql`) → Export data → CSV into `evidence/t01/before/`.
5. `SELECT CONCAT('EXPLAIN ANALYZE ', QUERY_SAMPLE_TEXT, ';') … ORDER BY SUM_TIMER_WAIT DESC LIMIT 10`,
   copy, run with Alt+X → one plan per tab → `evidence/t01/before/explain/`.
Results: `evidence/t01/before/top10.md` and `root_causes.md`.
