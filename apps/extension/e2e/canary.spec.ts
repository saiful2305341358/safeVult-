// Plan step 4.7 / Schema §7: plaintext canary. Values go in through the real extension (its
// crypto, its UI); then neither the test database dump nor the API logs may contain them in any
// encoding.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACCOUNT_PASSWORD,
  MASTER_PASSWORD,
  addLogin,
  expect,
  onboard,
  submitLogin,
  test,
  uniqueEmail,
} from './fixtures.js';
import { encodings } from './canary-encodings.js';
import { API_LOG_FILE, FIXTURE_ORIGIN } from './ports.js';
import { clickShadow, expectShadowButton, shadowNames } from './shadow.js';

// Schema §7 canary values.
const CANARY = {
  username: 'canary-user@example.test',
  password: 'CanaryP@ss-9f3k',
  url: 'https://canary.example.test/login',
  host: 'canary.example.test',
};
// Captured through the save banner on the fixture site (the other way a login enters the vault).
const CAPTURED = { username: 'captured-canary-7q2w', password: 'CapturedP@ss-4h8z' };

function testDatabaseDump(): string {
  return execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '-U',
      'postgres',
      '--data-only',
      'securevault_test',
    ],
    {
      cwd: join(import.meta.dirname, '..', '..', '..'),
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    },
  );
}

test('no plaintext canary in pg_dump or API logs', async ({ context, dashboardUrl }) => {
  const email = uniqueEmail('canary');
  const dash = await context.newPage();
  const { recoveryKey } = await onboard(dash, dashboardUrl, email);
  await addLogin(dash, dashboardUrl, CANARY);

  const page = await context.newPage();
  await submitLogin(page, `${FIXTURE_ORIGIN}/login.html`, CAPTURED);
  await expectShadowButton(page, 'Save');
  await clickShadow(page, 'Save');
  await expect.poll(() => shadowNames(page, 'button')).toEqual([]);
  await dash.goto(dashboardUrl('/passwords'));
  await expect(dash.getByRole('table', { name: 'Saved logins' })).toContainText(CANARY.host);
  await expect(dash.getByRole('table', { name: 'Saved logins' })).toContainText(CAPTURED.username);
  await dash.waitForTimeout(500); // let the API flush its last log lines

  const dump = testDatabaseDump();
  const logs = readFileSync(API_LOG_FILE, 'utf8');

  // Controls: the dump and the logs really are from this run.
  expect(dump).toContain(email); // account email is stored in plaintext by design
  expect(logs).toContain('/api/v1/vault/items');

  const secrets: Record<string, string> = {
    'canary username': CANARY.username,
    'canary password': CANARY.password,
    'canary URL': CANARY.url,
    'canary host': CANARY.host,
    'captured username': CAPTURED.username,
    'captured password': CAPTURED.password,
    'Master Password': MASTER_PASSWORD,
    'Recovery Key': recoveryKey,
    'Recovery Key (no dashes)': recoveryKey.replaceAll('-', ''),
  };
  const found: string[] = [];
  for (const [label, value] of Object.entries(secrets)) {
    for (const form of encodings(value)) {
      if (dump.includes(form)) found.push(`${label} in pg_dump as "${form}"`);
      if (logs.includes(form)) found.push(`${label} in API logs as "${form}"`);
    }
  }
  // The account password is sent to the API by design (login), stored only as a bcrypt hash and
  // never logged.
  for (const form of encodings(ACCOUNT_PASSWORD)) {
    if (dump.includes(form)) found.push(`account password in pg_dump as "${form}"`);
    if (logs.includes(form)) found.push(`account password in API logs as "${form}"`);
  }
  test.info().annotations.push({
    type: 'scanned',
    description: `pg_dump ${String(dump.length)} chars, API log ${String(logs.length)} chars, ${String(Object.keys(secrets).length + 1)} canaries × UTF-8/hex/Base64`,
  });
  expect(found).toEqual([]);
});
