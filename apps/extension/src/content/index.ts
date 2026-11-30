/**
 * Content script entry (TRD §5.1, §10; AppFlow §6): mounts the closed shadow-root UI host
 * `<securevault-ui>` at the end of `<body>` and starts autofill. Top frame only, logs nothing.
 */
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { send } from '../lib/messaging.js';
import { isEligiblePage, startAutofill } from './autofill.js';
import contentCss from './ui/content.css?inline';
import { createWidgets, type Widgets } from './ui/widgets.js';

export const UI_HOST_TAG = 'securevault-ui';

/** Re-attach the host if the page (e.g. an SPA re-rendering `<body>`) removed it. */
function reattaching(widgets: Widgets, host: HTMLElement, doc: Document): Widgets {
  const ensure = (): void => {
    if (!host.isConnected) doc.body.append(host);
  };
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

export async function startContent(ctx: ContentScriptContext): Promise<void> {
  if (!isEligiblePage(location)) return;
  const ui = await createShadowRootUi(ctx, {
    name: UI_HOST_TAG,
    position: 'inline',
    anchor: 'body',
    append: 'last',
    mode: 'closed',
    css: contentCss,
    onMount: (container) => createWidgets(container),
    onRemove: (widgets) => widgets?.destroy(),
  });
  ui.mount();
  const widgets = ui.mounted;
  if (widgets === undefined) return;
  const autofill = startAutofill({
    doc: document,
    location,
    send,
    widgets: reattaching(widgets, ui.shadowHost, document),
  });
  ctx.onInvalidated(() => {
    autofill.stop();
  });
  await autofill.scan();
}
