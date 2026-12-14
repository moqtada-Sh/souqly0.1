import type { Logger } from '../lib/logger.js';

declare global {
  // Express augments its Request type through this global namespace.

  namespace Express {
    interface Request {
      /** Request id: echoed in the X-Request-Id header, every log line and every error body. */
      id: string;
      /** Logger bound to this request (carries reqId). */
      log: Logger;
    }
  }
}

export {};
