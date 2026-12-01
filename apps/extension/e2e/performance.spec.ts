// Plan step 4.9: performance bench (PRD §6 targets). Run with `npm run e2e:bench`; excluded from
// the normal E2E run (`@bench`). Numbers are measured, never tuned: if a target is missed the
// Progress log says so and proposes a fix step.
//
// Timing points (all inside the browser, so Playwright's own latency is not counted):
// - unlock: [Unlock] click → home shows "Saved logins 200" (Argon2id + DEK unwrap + fetch +
//   decrypting 200 url/username pairs + render), measured in the dashboard page.
// - chip:   form inserted into the page → fill chip painted (rAF probe with elementFromPoint, which
//   hits the closed-shadow host once the chip covers the field's right edge).
// - fill:   pointerdown on the chip → the password field's `input` event.
// - popup:  popup navigation start → Summary card in the DOM (`performance.now()` in the popup).
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { MASTER_PASSWORD, expect, lockVault, onboard, test, uniqueEmail } from './fixtures.js';
import { FIXTURE_ORIGIN } from './ports.js';

// Overridable only to debug the bench quickly; recorded numbers use the defaults.
const RUNS = Number(process.env.SV_BENCH_RUNS ?? 20);
const ITEMS = Number(process.env.SV_BENCH_ITEMS ?? 200);
const progress = (msg: string): void => {
  console.log(`[bench] ${msg}`);
};

function stats(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b);
  const pick = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? NaN;
  return {
    n: s.length,
    p50: Math.round(pick(0.5)),
    p95: Math.round(pick(0.95)),
    max: Math.round(s[s.length - 1] ?? NaN),
  };
}

interface WorkerChrome {
  windows: {
    create(info: {
      url: string;
      focused: boolean;
      width: number;
      height: number;
    }): Promise<unknown>;
  };
}

async function openPopup(context: BrowserContext, worker: Worker, popupUrl: string): Promise<Page> {
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    worker.evaluate(async (url) => {
      const { chrome } = globalThis as unknown as { chrome: WorkerChrome };
      await chrome.windows.create({ url, focused: false, width: 380, height: 600 });
    }, popupUrl),
  ]);
  return popup;
}

test('@bench unlock (200 items), autofill, popup', async ({
  context,
  dashboardUrl,
  serviceWorker,
  popupUrl,
}) => {
  test.setTimeout(600_000);
  const results: Record<string, ReturnType<typeof stats>> = {};
  const dash = await context.newPage();
  await onboard(dash, dashboardUrl, uniqueEmail('bench'));

  await test.step(`seed ${String(ITEMS)} logins through the dashboard's messaging`, async () => {
    const created = await dash.evaluate(async (n) => {
      const { chrome } = globalThis as unknown as {
        chrome: { runtime: { sendMessage(m: unknown): Promise<{ ok: boolean }> } };
      };
      let ok = 0;
      for (let i = 0; i < n; i++) {
        const r = await chrome.runtime.sendMessage({
          type: 'vault.create',
          payload: {
            url:
              i === 0
                ? 'http://localhost:5174/login.html'
                : `https://site-${String(i)}.example/login`,
            username: `user${String(i)}@example.com`,
            password: `password-${String(i)}-${'x'.repeat(16)}`,
          },
        });
        if (r.ok) ok++;
      }
      return ok;
    }, ITEMS);
    expect(created).toBe(ITEMS);
    progress(`seeded ${String(created)}`);
  });

  await test.step('unlock with 200 items (target ≤ 2 s)', async () => {
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      await lockVault(dash, dashboardUrl);
      await dash.getByLabel('Master Password', { exact: true }).fill(MASTER_PASSWORD);
      const ms = await dash.evaluate(async (n) => {
        const button = [...document.querySelectorAll('button')].find(
          (b) => b.textContent === 'Unlock',
        );
        if (button === undefined) throw new Error('no Unlock button');
        const t0 = performance.now();
        button.click();
        return new Promise<number>((resolve) => {
          const check = () => {
            const stat = [...document.querySelectorAll('dt, span, p')].find(
              (e) => e.textContent.trim() === 'Saved logins',
            );
            const card = stat?.closest('div, section, article');
            if (location.hash === '#/' && card?.textContent.includes(String(n)) === true)
              resolve(performance.now() - t0);
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      }, ITEMS);
      samples.push(ms);
      progress(`unlock ${String(Math.round(ms))} ms`);
    }
    results.unlock200 = stats(samples);
  });

  await test.step(`autofill × ${String(RUNS)} (targets ≤ 500 ms p95)`, async () => {
    const chip: number[] = [];
    const fill: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      // A fresh tab per run: `autofill.fill` is limited to 10/min per tab (TRD §7), a security
      // limit the bench must not trip.
      const page = await context.newPage();
      await page.goto(`${FIXTURE_ORIGIN}/login-no-form.html`); // eligible page, starts with a form
      await page.evaluate(() => {
        document.body.innerHTML = '';
      });
      await page.waitForTimeout(400); // let the content script settle on the empty page
      const tChip = await page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            document.body.insertAdjacentHTML(
              'beforeend',
              '<form id="f" style="margin:40px"><input id="u" autocomplete="username" style="display:block;width:260px;height:32px"><input id="p" type="password" style="display:block;width:260px;height:32px"><button type="submit">Sign in</button></form>',
            );
            const t0 = performance.now();
            const u = document.querySelector('#u');
            if (u === null) {
              reject(new Error('no field'));
              return;
            }
            const probe = () => {
              const r = u.getBoundingClientRect();
              const hit = document.elementFromPoint(r.right - 40, r.top + r.height / 2);
              if (hit?.tagName === 'SECUREVAULT-UI') resolve(performance.now() - t0);
              else if (performance.now() - t0 > 5000) reject(new Error('no chip within 5 s'));
              else requestAnimationFrame(probe);
            };
            requestAnimationFrame(probe);
          }),
      );
      chip.push(tChip);
      progress(`chip ${String(Math.round(tChip))} ms`);
      await page.evaluate(() => {
        const w = window as unknown as { __svFill?: Promise<number> };
        w.__svFill = new Promise<number>((resolve, reject) => {
          setTimeout(() => {
            reject(new Error('no fill within 5 s'));
          }, 5000);
          let t0 = 0;
          document.addEventListener('pointerdown', (e) => (t0 = e.timeStamp), {
            capture: true,
            once: true,
          });
          document.querySelector('#p')?.addEventListener(
            'input',
            (e) => {
              resolve(e.timeStamp - t0);
            },
            { once: true },
          );
        });
      });
      const box = await page.locator('#u').boundingBox();
      if (box === null) throw new Error('no box');
      await page.mouse.click(box.x + box.width - 40, box.y + box.height / 2);
      fill.push(
        await page.evaluate(() => (window as unknown as { __svFill: Promise<number> }).__svFill),
      );
      await expect(page.locator('#p')).not.toHaveValue('');
      await page.close();
    }
    results.formVisibleToChip = stats(chip);
    results.chipClickToFilled = stats(fill);
  });

  await test.step(`popup × ${String(RUNS)} (target ≤ 300 ms p95)`, async () => {
    const site = await context.newPage();
    await site.goto(`${FIXTURE_ORIGIN}/cookies.html`);
    await site.waitForTimeout(3000); // recorded once (popup then reads live + stored data)
    const samples: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const popup = await openPopup(context, serviceWorker, popupUrl);
      const handle = await popup.waitForFunction(
        () =>
          document.querySelector('[aria-label="Summary"]') === null ? false : performance.now(),
        undefined,
        { polling: 'raf', timeout: 10_000 },
      );
      samples.push((await handle.jsonValue()) as number);
      progress(`popup ${String(Math.round(samples[samples.length - 1] ?? 0))} ms`);
      await popup.close();
    }
    results.popupToReport = stats(samples);
  });

  test.info().annotations.push({ type: 'results (ms)', description: JSON.stringify(results) });
  console.log('BENCH', JSON.stringify(results));
});
