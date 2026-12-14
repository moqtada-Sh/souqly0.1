import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import { errorHandler } from '../src/middleware/errors.js';
import { requestContext } from '../src/middleware/requestContext.js';

describe('ops endpoints', () => {
  const app = createApp();

  it('GET /health returns process status and a request id', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reuses a safe incoming X-Request-Id and rejects an unsafe one', async () => {
    const ok = await request(app).get('/health').set('X-Request-Id', 'demo-123');
    expect(ok.headers['x-request-id']).toBe('demo-123');
    const bad = await request(app).get('/health').set('X-Request-Id', 'bad id <script>');
    expect(bad.headers['x-request-id']).not.toBe('bad id <script>');
  });

  it('GET /metrics exposes the latency histogram', async () => {
    await request(app).get('/health');
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('http_request_duration_seconds_bucket');
    expect(res.text).toContain('route="/health"');
  });

  it('unknown routes return the standard error shape', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('malformed JSON returns 400 INVALID_JSON', async () => {
    const res = await request(app).post('/api/anything').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('error mapping', () => {
  function appThrowing(err: unknown) {
    const a = express();
    a.use(requestContext);
    a.get('/x', (_req, _res, next) => next(err));
    a.use(errorHandler);
    return a;
  }

  it('maps MySQL 3024 (MAX_EXECUTION_TIME fired) to 503 QUERY_TIMEOUT', async () => {
    const err = Object.assign(
      new Error('Query execution was interrupted, maximum statement execution time exceeded'),
      {
        errno: 3024,
        code: 'ER_QUERY_TIMEOUT',
      },
    );
    const res = await request(appThrowing(err)).get('/x');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('QUERY_TIMEOUT');
    expect(res.headers['retry-after']).toBe('5');
  });

  it('maps an exhausted deadlock retry to 503 TX_CONFLICT', async () => {
    const err = Object.assign(new Error('Deadlock found'), { errno: 1213, code: 'ER_LOCK_DEADLOCK' });
    const res = await request(appThrowing(err)).get('/x');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('TX_CONFLICT');
  });

  it('maps a lost tunnel to 503 DB_UNAVAILABLE', async () => {
    const err = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const res = await request(appThrowing(err)).get('/x');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DB_UNAVAILABLE');
  });

  it('keeps AppError status/code and hides unknown errors behind 500', async () => {
    const res1 = await request(appThrowing(new AppError(409, 'OUT_OF_STOCK', 'no stock'))).get('/x');
    expect(res1.status).toBe(409);
    expect(res1.body.error).toMatchObject({ code: 'OUT_OF_STOCK', message: 'no stock' });

    const res2 = await request(appThrowing(new Error('secret internals'))).get('/x');
    expect(res2.status).toBe(500);
    expect(res2.body.error.message).toBe('Internal server error');
  });
});
