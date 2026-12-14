import client from 'prom-client';

// Dedicated registry so tests can create several apps without "metric already registered" errors.
export const registry = new client.Registry();
registry.setDefaultLabels({ service: 'souqly-api' });
client.collectDefaultMetrics({ register: registry });

/** Per-request latency, labelled by route pattern (not raw URL, to keep cardinality bounded). */
export const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency by route, method and status',
  labelNames: ['route', 'method', 'status_code'] as const,
  // Buckets around the course targets: 1 s (store pages, checkout) and 2 s (search, dashboards).
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  registers: [registry],
});

/** Statements stopped by the MAX_EXECUTION_TIME hint (MySQL error 3024). */
export const dbQueryTimeouts = new client.Counter({
  name: 'db_query_timeouts_total',
  help: 'Statements stopped by MAX_EXECUTION_TIME (ER_QUERY_TIMEOUT 3024)',
  labelNames: ['route'] as const,
  registers: [registry],
});
