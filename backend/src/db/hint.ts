import { config } from '../config.js';

/**
 * The optimizer hint every app statement carries (same text as db/t01/queries.js), so
 * performance_schema digests of the app match the T01/T02 measurements and no statement
 * can run longer than the cap. When it fires MySQL returns 3024 → the API answers 503.
 */
export const H = `/*+ MAX_EXECUTION_TIME(${config.DB_MAX_EXECUTION_MS}) */`;
