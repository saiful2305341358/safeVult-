// Plan step 1.5: email templates + Nodemailer mailer (TRD §4.1, §13).
import { EMAIL_CODE_PURPOSES } from '@securevault/shared';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import {
  createMailer,
  createSmtpTransport,
  sendCodeEmail,
  type MailTransport,
} from '../src/email/mailer.js';
import { renderCodeEmail } from '../src/email/templates.js';
import { testConfig } from './helpers.js';

interface JsonMail {
  from: { address: string; name: string };
  to: { address: string }[];
  subject: string;
  text: string;
  html: string;
}

/** Nodemailer's JSON transport renders the full message without sending; we keep each one. */
function jsonTransport(): MailTransport & { sent: JsonMail[] } {
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const sent: JsonMail[] = [];
  return {
    sent,
    async sendMail(mail: SendMailOptions) {
      const info = await transport.sendMail(mail);
      sent.push(JSON.parse(info.message) as JsonMail);
      return info;
    },
  };
}

const CODE = '048213';
const NO_LINKS = /https?:|www\.|<a\b|href=/i;

describe.each(EMAIL_CODE_PURPOSES)('%s email', (purpose) => {
  it('is sent through the injected transport with from/to/subject/text/html', async () => {
    const transport = jsonTransport();
    const mailer = createMailer(testConfig(), transport);
    await sendCodeEmail(mailer, 'rafi@example.test', purpose, CODE);

    expect(transport.sent).toHaveLength(1);
    const mail = transport.sent[0];
    if (mail === undefined) throw new Error('no mail');
    expect(mail.from).toEqual({ address: 'no-reply@securevault.local', name: 'SecureVault' });
    expect(mail.to).toEqual([{ address: 'rafi@example.test', name: '' }]);
    expect(mail.subject).toBe(renderCodeEmail(purpose, CODE).subject);
    expect(mail.text).toContain(CODE);
    expect(mail.html).toContain(CODE);
  });

  it('shows the code large, says it expires in 10 minutes, and has no links', () => {
    const { subject, text, html } = renderCodeEmail(purpose, CODE);
    expect(subject).not.toContain(CODE);
    expect(text).toContain('This code expires in 10 minutes.');
    expect(html).toContain('This code expires in 10 minutes.');
    expect(html).toMatch(new RegExp(`font-size:32px[^>]*>${CODE}</p>`));
    expect(text).not.toMatch(NO_LINKS);
    expect(html).not.toMatch(NO_LINKS);
    expect(html).not.toMatch(/<script|<img|<link/i);
  });
});

describe('template copy', () => {
  it('uses a distinct subject per purpose', () => {
    const subjects = EMAIL_CODE_PURPOSES.map((p) => renderCodeEmail(p, CODE).subject);
    expect(new Set(subjects).size).toBe(EMAIL_CODE_PURPOSES.length);
  });

  it('reset_password says the Master Password and saved logins are unaffected', () => {
    expect(renderCodeEmail('reset_password', CODE).text).toContain(
      'This resets your account password only. Your Master Password and saved logins are not affected.',
    );
  });

  it('recover_vault says the Recovery Key is also needed', () => {
    expect(renderCodeEmail('recover_vault', CODE).text).toContain(
      'You will also need your Recovery Key.',
    );
  });

  it.each(['12345', '1234567', 'abcdef', '<b>1</b>', ''])('refuses code %j', (bad) => {
    expect(() => renderCodeEmail('verify_email', bad)).toThrow(RangeError);
  });
});

describe('MIME output', () => {
  it('is multipart/alternative with a text and an HTML part', async () => {
    const stream = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: 'unix',
    });
    const raw: string[] = [];
    const mailer = createMailer(testConfig(), {
      async sendMail(mail) {
        const info = await stream.sendMail(mail);
        // `buffer: true` yields a Buffer (the type also allows a stream).
        raw.push(Buffer.isBuffer(info.message) ? info.message.toString('utf8') : '');
        return info;
      },
    });
    await sendCodeEmail(mailer, 'nadia@example.test', 'verify_email', CODE);
    const message = raw[0] ?? '';
    expect(message).toMatch(/Content-Type: multipart\/alternative/);
    expect(message).toMatch(/Content-Type: text\/plain; charset=utf-8/);
    expect(message).toMatch(/Content-Type: text\/html; charset=utf-8/);
    expect(message).toMatch(/^Subject: Your SecureVault verification code$/m);
  });
});

describe('createSmtpTransport', () => {
  type SmtpOptions = { options: Record<string, unknown> };
  const optionsOf = (t: MailTransport): Record<string, unknown> =>
    (t as unknown as SmtpOptions).options;

  it('targets the configured SMTP server without auth in development (Mailpit)', () => {
    const options = optionsOf(createSmtpTransport(testConfig()));
    expect(options).toMatchObject({
      host: 'localhost',
      port: 1025,
      secure: false,
      requireTLS: false,
      logger: false,
    });
    expect(options.auth).toBeUndefined();
  });

  it('uses auth when configured, implicit TLS on 465, and requires TLS in production', () => {
    const options = optionsOf(
      createSmtpTransport(
        testConfig({
          NODE_ENV: 'production',
          TRUST_PROXY: 'true',
          SMTP_HOST: 'smtp.example.test',
          SMTP_PORT: '465',
          SMTP_USER: 'mailer',
          SMTP_PASS: 'pw',
        }),
      ),
    );
    expect(options).toMatchObject({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      requireTLS: true,
      auth: { user: 'mailer', pass: 'pw' },
    });
  });
});
