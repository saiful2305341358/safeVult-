// Background service worker (TRD §6). All listeners are registered synchronously inside
// `startBackground` (TRD §5.4).
import { startBackground } from '../src/background/index.js';

export default defineBackground(() => {
  startBackground();
});
