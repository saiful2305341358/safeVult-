/// <reference types="node" />
/**
 * CSV → `src/background/cookie-tracker/cookie-db.generated.json` (TRD §11.5). Offline: reads the
 * pinned CSV committed in `data/open-cookie-database/`. Run: `npm run cookie-db`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCookieDb } from './cookie-db-build.js';

const root = join(import.meta.dirname, '..');
const csv = readFileSync(join(root, 'data/open-cookie-database/open-cookie-database.csv'), 'utf8');
const { db, rows, duplicates } = buildCookieDb(csv);
const out = join(root, 'src/background/cookie-tracker/cookie-db.generated.json');
const json = `${JSON.stringify(db)}\n`;
writeFileSync(out, json);
const kb = (Buffer.byteLength(json) / 1024).toFixed(1);
process.stdout.write(
  `cookie DB: ${String(rows)} rows → ${String(Object.keys(db.exact).length)} exact + ${String(db.wildcard.length)} wildcard (${String(duplicates)} duplicates skipped), ${kb} KB\n`,
);
