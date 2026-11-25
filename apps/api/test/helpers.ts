import { Writable } from 'node:stream';
import { loadConfig, type Config } from '../src/config.js';
import { createLogger, type Logger } from '../src/logger.js';

/** A valid test configuration (no network services are contacted in step 0.5). */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://securevault_app:devpass@localhost:5432/securevault_test',
    CODE_PEPPER: 'a'.repeat(64),
    LOG_LEVEL: 'info',
    ...overrides,
  });
}

/** Logger that records every emitted log line as parsed JSON. */
export function captureLogger(config: Config = testConfig()): {
  logger: Logger;
  lines: () => Record<string, unknown>[];
  raw: () => string;
} {
  const chunks: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      chunks.push(chunk.toString('utf8'));
      cb();
    },
  });
  const logger = createLogger(config, sink);
  const raw = (): string => chunks.join('');
  return {
    logger,
    raw,
    lines: () =>
      raw()
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}
