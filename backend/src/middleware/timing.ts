import type { Request, RequestHandler } from 'express';
import { httpDuration } from '../lib/metrics.js';

const QUIET_ROUTES = new Set(['/health', '/metrics']);

/** Route pattern (e.g. /api/stores/:slug), never the raw URL, so metric labels stay bounded. */
export function routeLabel(req: Request): string {
  const route = (req.route as { path?: unknown } | undefined)?.path;
  return typeof route === 'string' ? `${req.baseUrl}${route}` : 'unmatched';
}

/**
 * Per-request latency → one pino line (reqId, route, status, ms) and the
 * http_request_duration_seconds histogram exposed on /metrics.
 */
export const timing: RequestHandler = (req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = routeLabel(req);
    httpDuration.observe({ route, method: req.method, status_code: String(res.statusCode) }, seconds);
    const line = {
      method: req.method,
      route,
      url: req.originalUrl,
      status: res.statusCode,
      ms: Math.round(seconds * 10_000) / 10,
    };
    if (QUIET_ROUTES.has(route)) req.log.debug(line, 'request');
    else if (res.statusCode >= 500) req.log.error(line, 'request');
    else req.log.info(line, 'request');
  });
  next();
};
