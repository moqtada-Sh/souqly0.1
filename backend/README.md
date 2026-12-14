# Souqly backend

Express + TypeScript API on `shopdb_full` (raw SQL with mysql2, no ORM). Full docs come with later phases;
this is the setup that works today (phase 1: skeleton + ops endpoints).

## Setup (Windows)

1. Node 20+ (tested on 22). In `backend/`: `npm install`.
2. `copy .env.example .env` and fill in `DB_PASSWORD` (souqly_app) and `JWT_SECRET` (≥ 32 chars:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`).
3. Open the SSH tunnel (keep the window open): `ssh -N -L 13306:127.0.0.1:3306 dbadmin@<server>`.
4. Start Docker Desktop, then from the repo root: `docker compose -f ops/docker-compose.yml up -d` (Redis).

## Commands

| Command                                                 | What it does                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| `npm run db:ping`                                       | `SELECT 1` + server version through the tunnel, as `souqly_app` |
| `npm run dev`                                           | API with reload on http://localhost:4000                        |
| `npm test`                                              | vitest (no DB needed for the phase-1 tests)                     |
| `npm run typecheck` / `npm run lint` / `npm run format` | strict TS / ESLint / Prettier                                   |

## Ops endpoints

| Endpoint            | Meaning                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`       | process liveness (no dependencies)                                                                                                     |
| `GET /health/db`    | `SELECT 1` through the pool, server version, pool counters, replica placeholder; 503 if down                                           |
| `GET /health/redis` | Redis `PING`; 503 if down                                                                                                              |
| `GET /metrics`      | Prometheus: `http_request_duration_seconds{route,method,status_code}`, `db_pool_connections`, `db_query_timeouts_total`, Node defaults |

## Error shape

Every error: `{"error":{"code","message","requestId"[,"details"]}}`; the same id is in the `X-Request-Id`
header and in every log line. MySQL 3024 (the `MAX_EXECUTION_TIME` hint fired) → `503 QUERY_TIMEOUT`;
tunnel down → `503 DB_UNAVAILABLE`.
