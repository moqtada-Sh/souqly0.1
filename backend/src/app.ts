import cors from 'cors';
import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { requestContext } from './middleware/requestContext.js';
import { timing } from './middleware/timing.js';
import { opsRouter } from './modules/ops/ops.routes.js';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(requestContext);
  app.use(timing);
  app.use(helmet());
  app.use(
    cors({
      origin: config.CORS_ORIGIN,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  // Ops endpoints live at the root (Prometheus / uptime checkers expect /metrics and /health).
  app.use(opsRouter);

  const api = Router();
  api.use(
    rateLimit({
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      limit: config.RATE_LIMIT_MAX,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (req, res) => {
        res
          .status(429)
          .json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', requestId: req.id } });
      },
    }),
  );
  // Domain routers are mounted here phase by phase (auth, catalog, cart, checkout, orders, merchant, admin).
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
