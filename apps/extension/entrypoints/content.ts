// Content script (TRD §5.1, §10). Top frame only, isolated world. Logs nothing.
import { startContent } from '../src/content/index.js';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  allFrames: false,
  world: 'ISOLATED',
  main(ctx) {
    void startContent(ctx).catch(() => undefined);
  },
});
