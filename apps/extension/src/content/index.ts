/**
 * Content script entry (TRD §5.1, §10; AppFlow §6): mounts the closed shadow-root UI host
 * `<securevault-ui>` at the end of `<body>` and starts autofill. Top frame only, logs nothing.
 */
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { send } from '../lib/messaging.js';
import { isEligiblePage, startAutofill } from './autofill.js';
import { startCapture } from './capture.js';
import contentCss from './ui/content.css?inline';
import { createCaptureUi, type CaptureUi } from './ui/save-banner.js';
import { createWidgets, type Widgets } from './ui/widgets.js';

export const UI_HOST_TAG = 'securevault-ui';

/** Re-attach the host if the page (e.g. an SPA re-rendering `<body>`) removed it. */
function ensureAttached(host: HTMLElement, doc: Document): () => void {
  return () => {
    if (!host.isConnected) doc.body.append(host);
  };
}

function reattaching(widgets: Widgets, ensure: () => void): Widgets {
  return {
    ...widgets,
    showChip: (...args) => {
      ensure();
      widgets.showChip(...args);
    },
    showChooser: (...args) => {
      ensure();
      widgets.showChooser(...args);
    },
    showLockedHint: (...args) => {
      ensure();
      widgets.showLockedHint(...args);
    },
  };
}

function reattachingUi(ui: CaptureUi, ensure: () => void): CaptureUi {
  return {
    ...ui,
    showBanner: (...args) => {
      ensure();
      ui.showBanner(...args);
    },
    showToast: (...args) => {
      ensure();
      ui.showToast(...args);
    },
  };
}

export async function startContent(ctx: ContentScriptContext): Promise<void> {
  if (!isEligiblePage(location)) return;
  const ui = await createShadowRootUi(ctx, {
    name: UI_HOST_TAG,
    position: 'inline',
    anchor: 'body',
    append: 'last',
    mode: 'closed',
    css: contentCss,
    onMount: (container) => ({
      widgets: createWidgets(container),
      captureUi: createCaptureUi(container),
    }),
    onRemove: (mounted) => {
      mounted?.widgets.destroy();
      mounted?.captureUi.destroy();
    },
  });
  ui.mount();
  const mounted = ui.mounted;
  if (mounted === undefined) return;
  const ensure = ensureAttached(ui.shadowHost, document);
  const autofill = startAutofill({
    doc: document,
    location,
    send,
    widgets: reattaching(mounted.widgets, ensure),
  });
  const capture = startCapture({
    doc: document,
    send,
    ui: reattachingUi(mounted.captureUi, ensure),
  });
  ctx.onInvalidated(() => {
    autofill.stop();
    capture.stop();
  });
  await Promise.all([autofill.scan(), capture.showPending()]);
}
