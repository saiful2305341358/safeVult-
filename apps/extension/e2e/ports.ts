import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** E2E ports (TRD §14): fixture site, its "other origins", and an API on the test database. */
export const FIXTURE_ORIGIN = 'http://localhost:5174';
/** Third-party image host for the cookie tracker, and a cross-origin iframe source (4.4, 4.6). */
export const OTHER_ORIGIN = 'http://127.0.0.1:5175';
/** Same host as FIXTURE_ORIGIN, different port (4.4 "no fill on a different port"). */
export const OTHER_PORT_ORIGIN = 'http://localhost:5176';
export const FIXTURE_PORTS = [5174, 5175, 5176] as const;
export const E2E_API_PORT = 8081;
export const E2E_API_BASE_URL = `http://localhost:${String(E2E_API_PORT)}/api/v1`;
export const MAILPIT_URL = 'http://localhost:8025';
/** Everything the E2E API writes to stdout/stderr during a run (plan 4.7 scans it). */
export const API_LOG_FILE = join(tmpdir(), 'securevault-e2e-api.log');
