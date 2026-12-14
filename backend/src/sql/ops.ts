import type { RowDataPacket } from 'mysql2/promise';

// Ops statements. They deliberately carry NO MAX_EXECUTION_TIME hint: the T01/T02 ranking counts
// only hinted (application) statements, so health probes never pollute the measurements.

/** Liveness of the DB link: one round trip, no table access. */
export const DB_PING = 'SELECT 1 AS ok, VERSION() AS version, DATABASE() AS db, CURRENT_USER() AS user';

export interface DbPingRow extends RowDataPacket {
  ok: number;
  version: string;
  db: string;
  user: string;
}
