/** An error the API returns on purpose, with an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** MySQL error numbers the app reacts to. */
export const MYSQL = {
  /** ER_QUERY_TIMEOUT: the MAX_EXECUTION_TIME hint fired. */
  QUERY_TIMEOUT: 3024,
  /** ER_LOCK_DEADLOCK */
  DEADLOCK: 1213,
  /** ER_LOCK_WAIT_TIMEOUT */
  LOCK_WAIT_TIMEOUT: 1205,
  /** ER_DUP_ENTRY */
  DUP_ENTRY: 1062,
} as const;

export interface MysqlError extends Error {
  errno: number;
  code: string;
  sqlState?: string;
}

export function isMysqlError(err: unknown): err is MysqlError {
  return (
    err instanceof Error &&
    typeof (err as Partial<MysqlError>).errno === 'number' &&
    typeof (err as Partial<MysqlError>).code === 'string'
  );
}

const CONNECTION_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR',
  'ER_CON_COUNT_ERROR',
]);

/** True when the database (or the SSH tunnel in front of it) cannot be reached. */
export function isDbUnavailable(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && CONNECTION_CODES.has(code);
}
