/**
 * SECURITY: TRD §12.13 — no `eval` / `new Function`. zod 4 otherwise probes `Function('')` and,
 * where allowed (Node: the API), compiles object parsers with `new Function`; in the extension
 * the CSP blocks the probe but Chrome still reports a CSP violation. `jitless` turns both off.
 * Imported first by this package's index, so it runs before any schema is used.
 */
import { z } from 'zod';

z.config({ jitless: true });
