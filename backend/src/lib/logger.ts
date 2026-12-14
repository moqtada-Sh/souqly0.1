import pino from 'pino';
import { config } from '../config.js';

// One logger for the process. Request-scoped children carry `reqId` (see middleware/requestContext.ts).
// Anything that could hold a secret is redacted before it is written.
export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: { service: 'souqly-api' },
  redact: {
    paths: [
      'password',
      '*.password',
      'password_hash',
      '*.password_hash',
      'token',
      '*.token',
      'authorization',
      '*.authorization',
      'headers.authorization',
      'headers.cookie',
    ],
    censor: '[redacted]',
  },
  ...(config.NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l', singleLine: true } } }
    : {}),
});

export type Logger = typeof logger;
