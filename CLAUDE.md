# Souqly — standing rules for Claude Code (read every session)

Group final project for DB102 Advanced Database Systems (Arab American University, Fall 2026).
Team: Moqtada Shehadeh (lead, backend), Batool AbuYaman, Masa AbuLawi. Deadline: Thu 24 Dec 2026, 23:59.
Grading is from a video + a live check: **every claim needs evidence that can be reproduced live**.

## Talk to me
- Reply in **Arabic (Levantine dialect)**, keep English technical terms. Code, comments, commit messages, docs: English.
- Work in phases; at the end of each phase give a short report: what you built, how to run it, what is left.

## The database (shared course server — treat it with care)
- MySQL 8.4.13 on server `db102-souqly`, reached only through an SSH tunnel that I keep open:
  `ssh -N -L 13306:127.0.0.1:3306 dbadmin@2.29.211.241` → `127.0.0.1:13306`, schema `shopdb_full`.
- Two MySQL users:
  - `souqly_app` — the web app's user (backend uses ONLY this one).
  - `souqly_dba` — measurement/operations only (performance_schema, SET GLOBAL, backups). Never used by the app.
- Passwords live in `.env` files that are git-ignored. Never print, log, or commit a password.
- Size: ~68M rows. tenants 180 · stores 200 · customers 1.49M · products 60K · orders 5.7M · order_items 13.2M ·
  payments 5.8M · events ~44M (4.1 GB, **PK only, no secondary index**). Buffer pool 4 GB.
- Any statement that changes the schema or writes outside the app's normal flow (CREATE/ALTER/DROP, bulk
  UPDATE/DELETE, migrations, seeds, SET GLOBAL, TRUNCATE) must be **shown to me and approved before it runs**
  on the server. Write it as a migration file first.
- Never run an unbounded `SELECT` on `events`, `order_items`, `orders`, `payments` while exploring: always
  `LIMIT`, and prefer `EXPLAIN` over running a heavy query to "see what happens".

## Hard rules for this project
1. **No new indexes until T02.** The T01 baseline (`evidence/t01/before/`) was measured without them; T02 must
   show before/after. Proposed indexes are listed in `evidence/t01/before/root_causes.md` — do NOT create them.
   Do not hide slow queries behind caches either (no Redis caching of query results before T02 is measured).
2. **Tenant predicate in every tenant query** (T03 rule 4): every statement on tenant-owned tables carries
   `store_id = ?` (and joins stay inside the store). The tenant comes from the authenticated JWT, never from the
   request body/query/path.
3. **Raw SQL with mysql2 and placeholders**, no ORM for queries. The read statements must keep the exact shape
   of `db/t01/queries.js` (same columns, same predicates, same `/*+ MAX_EXECUTION_TIME(...) */` hint) so the
   T01/T02 measurements match the app. If a statement must change (e.g. adding `store_id`), update
   `db/t01/queries.js` too and note it in the phase report.
4. Every write that touches more than one row/table is one **atomic transaction** with documented rules (T04).
5. Never weaken safety to make something pass (no disabling FK checks, no `SET sql_safe_updates=0` hacks,
   no skipping tests).

## Layout
`backend/` Express API · `frontend/` React (teammate) · `db/schema/` DDL + migrations + ERD ·
`db/tNN/` scripts per course objective · `evidence/tNN/` outputs of those scripts · `ops/` docker-compose,
backup, monitoring · `docs/` report material, API contract, prompts.

## Status
- T01 done (baseline, 14 Dec): `evidence/t01/before/top10.md`, `root_causes.md`, `explain/`.
- Backend: see `docs/prompts/01-backend.md`.
