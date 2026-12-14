import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, MYSQL, isDbUnavailable, isMysqlError } from '../lib/errors.js';
import { dbQueryTimeouts } from '../lib/metrics.js';
import { routeLabel } from './timing.js';

export interface ErrorBody {
  error: { code: string; message: string; requestId: string; details?: unknown };
}

/** 404 for any route that does not exist. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));
};

interface Mapped {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  retryAfter?: number;
}

function mapError(err: unknown): Mapped {
  if (err instanceof AppError) {
    return { status: err.status, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid request',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  // body-parser errors
  const type = (err as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed')
    return { status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body' };
  if (type === 'entity.too.large')
    return { status: 413, code: 'BODY_TOO_LARGE', message: 'Request body too large' };

  if (isMysqlError(err)) {
    if (err.errno === MYSQL.QUERY_TIMEOUT) {
      return {
        status: 503,
        code: 'QUERY_TIMEOUT',
        message: 'The database query took too long and was stopped. Try again later.',
        retryAfter: 5,
      };
    }
    if (err.errno === MYSQL.DEADLOCK || err.errno === MYSQL.LOCK_WAIT_TIMEOUT) {
      // Only reaches here after withTransaction exhausted its retries.
      return {
        status: 503,
        code: 'TX_CONFLICT',
        message: 'Too much contention, please retry.',
        retryAfter: 1,
      };
    }
  }
  if (isDbUnavailable(err)) {
    return { status: 503, code: 'DB_UNAVAILABLE', message: 'Database is unavailable', retryAfter: 5 };
  }
  return { status: 500, code: 'INTERNAL', message: 'Internal server error' };
}

/** The single error shape of the API: {error:{code,message,requestId[,details]}}. */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const m = mapError(err);
  const mysqlInfo = isMysqlError(err) ? { errno: err.errno, code: err.code } : undefined;

  if (m.code === 'QUERY_TIMEOUT') {
    dbQueryTimeouts.inc({ route: routeLabel(req) });
    req.log.warn({ mysql: mysqlInfo }, 'statement stopped by MAX_EXECUTION_TIME');
  } else if (m.status >= 500) {
    // Log message + MySQL code only: never the bound parameters or the full SQL text.
    const e =
      err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : { value: err };
    req.log.error({ err: e, mysql: mysqlInfo }, 'request failed');
  }

  if (m.retryAfter) res.setHeader('Retry-After', String(m.retryAfter));
  const body: ErrorBody = {
    error: {
      code: m.code,
      message: m.message,
      requestId: req.id,
      ...(m.details ? { details: m.details } : {}),
    },
  };
  res.status(m.status).json(body);
};
