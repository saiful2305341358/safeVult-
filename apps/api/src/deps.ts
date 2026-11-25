/** Runtime dependencies shared by feature modules (built in server.ts; faked in tests). */
import type { Config } from './config.js';
import type { Pool } from './db/pool.js';
import type { Mailer } from './email/mailer.js';
import type { Clock } from './lib/time.js';
import type { Logger } from './logger.js';

export interface ServiceDeps {
  config: Config;
  logger: Logger;
  /** App-role pool (RLS enforced). */
  pool: Pool;
  clock: Clock;
  mailer: Mailer;
}
