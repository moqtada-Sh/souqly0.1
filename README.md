# Souqly — Multi-tenant eCommerce Marketplace

DB102 Advanced Database Systems · Fall 2026 · Group 01
Team: Moqtada Shehadeh (lead), Batool AbuYaman, Masa AbuLawi

A multi-vendor marketplace on the course's multi-tenant MySQL database `shopdb_full`
(≈68M rows: 180 tenants, 200 stores, 1.5M customers, 5.7M orders, 13M order items, 44M events).

## Layout
| Folder | What is in it |
|---|---|
| `backend/` | Node.js + Express API (raw SQL, tenant middleware, checkout transaction) |
| `frontend/` | React + TypeScript storefront, merchant dashboard |
| `db/schema/` | full DDL, migrations (new indexes, users table), ERD |
| `db/t01/` … `db/t09/` | scripts that prove each course objective (run live in the video) |
| `evidence/` | outputs of those scripts: rankings, plans, before/after numbers |
| `ops/` | backup scripts, monitoring (Grafana/Prometheus), docker-compose |
| `docs/` | report and diagrams |

## Database access
The server is reached through an SSH tunnel:
`ssh -N -L 13306:127.0.0.1:3306 dbadmin@<server>` → MySQL on `127.0.0.1:13306`.
- `souqly_app`: the web app's user, `shopdb_full` only (least privilege).
- `souqly_dba`: measurement and operations (performance_schema, SET GLOBAL, backups).

## Course objectives
| Objective | Status | Where |
|---|---|---|
| T01 Query processing | baseline measured 14 Dec 2026 | `db/t01/`, `evidence/t01/before/` |
| T02 Indexing | next | `db/t02/` |
