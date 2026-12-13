/**
 * E2E fixture site (TRD §14): serves `test/fixtures/*.html` (the same pages the unit tests use)
 * on http://localhost:5174, :5175 and :5176, plus
 * - `/cookies.html` — sets first-party `session_id` and `_ga` and loads `/pixel.png` from
 *   127.0.0.1:5175 (third party) for the cookie tracker (plan 4.6);
 * - `/frame.html?src=…` — embeds another page in an iframe (cross-origin autofill test, 4.4);
 * - `POST /register` (register.html) → "Account created" page, or — for an email containing
 *   `taken` — the form again with an error (server rejected the registration);
 * - `POST /change-password` (change-password.html) → "Password changed" page, or — for current
 *   password `wrong-current` — the form again with an error;
 * - `POST /session` with password `wrong-password` → the login form again with an error;
 * - any other POST → a small "Signed in" page, so a submitted login navigates like a real site.
 * Run: `tsx e2e/fixture-server.ts`.
 */
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { FIXTURE_PORTS, OTHER_ORIGIN } from './ports.js';

const FIXTURES = join(import.meta.dirname, '..', 'test', 'fixtures');
const PIXEL = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const html = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

async function formBody(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/** A fixture page served again with an error message under its `<h1>` (server-side rejection). */
async function rerender(res: ServerResponse, name: string, error: string): Promise<void> {
  const page = await readFile(join(FIXTURES, name), 'utf8');
  send(
    res,
    200,
    'text/html',
    page.replace('</h1>', `</h1>\n    <p class="error" role="alert">${error}</p>`),
  );
}

async function handlePost(req: IncomingMessage, res: ServerResponse, path: string) {
  const body = await formBody(req);
  if (path === '/register') {
    if ((body.get('email') ?? '').includes('taken')) {
      await rerender(res, 'register.html', 'That email is already registered.');
      return;
    }
    send(res, 200, 'text/html', html('Welcome', '<h1>Account created</h1><p>Welcome aboard.</p>'));
    return;
  }
  if (path === '/change-password') {
    if (body.get('current') === 'wrong-current') {
      await rerender(res, 'change-password.html', 'Current password is incorrect.');
      return;
    }
    send(
      res,
      200,
      'text/html',
      html('Password changed', '<h1>Password changed</h1><p>Your password has been changed.</p>'),
    );
    return;
  }
  if (path === '/session' && body.get('password') === 'wrong-password') {
    await rerender(res, 'login.html', 'Incorrect username or password.');
    return;
  }
  send(res, 200, 'text/html', html('Signed in', '<h1>Signed in</h1>'));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'POST') {
    await handlePost(req, res, url.pathname);
    return;
  }
  if (url.pathname === '/health') {
    send(res, 200, 'text/plain', 'ok');
    return;
  }
  if (url.pathname === '/pixel.png') {
    send(res, 200, 'image/png', PIXEL);
    return;
  }
  if (url.pathname === '/cookies.html') {
    res.setHeader('Set-Cookie', [
      'session_id=fixture-session; Path=/; HttpOnly',
      '_ga=GA1.1.1.1; Path=/; Max-Age=31536000',
    ]);
    send(
      res,
      200,
      'text/html',
      html(
        'Cookie fixture',
        `<h1>Cookie fixture</h1><img src="${OTHER_ORIGIN}/pixel.png" alt="" width="1" height="1">`,
      ),
    );
    return;
  }
  if (url.pathname === '/frame.html') {
    const src = url.searchParams.get('src') ?? '';
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+\/[\w-]+\.html$/.test(src)) {
      send(res, 400, 'text/plain', 'bad src');
      return;
    }
    send(
      res,
      200,
      'text/html',
      html(
        'Frame',
        `<h1>Embedded login</h1><iframe src="${src}" width="420" height="320"></iframe>`,
      ),
    );
    return;
  }
  const name = /^\/([\w-]+\.html)$/.exec(url.pathname)?.[1];
  if (name === undefined) {
    send(res, 404, 'text/plain', 'not found');
    return;
  }
  try {
    send(res, 200, 'text/html', await readFile(join(FIXTURES, name)));
  } catch {
    send(res, 404, 'text/plain', 'not found');
  }
}

for (const port of FIXTURE_PORTS) {
  createServer((req, res) => {
    handle(req, res).catch(() => {
      send(res, 500, 'text/plain', 'error');
    });
  }).listen(port, '127.0.0.1');
}
