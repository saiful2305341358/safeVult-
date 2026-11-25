/**
 * Outgoing mail (TRD §4.1, §13): Nodemailer over SMTP — Mailpit in development, any SMTP
 * provider in production. Services depend on the `Mailer` interface; tests inject an
 * in-memory mailer or a Nodemailer test transport.
 */
import type { EmailCodePurpose } from '@securevault/shared';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import type { Config } from '../config.js';
import { renderCodeEmail } from './templates.js';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(mail: OutgoingMail): Promise<void>;
}

/** The part of a Nodemailer transporter we use; lets tests pass `jsonTransport` etc. */
export interface MailTransport {
  sendMail(mail: SendMailOptions): Promise<unknown>;
}

type SmtpConfig = Pick<
  Config,
  'NODE_ENV' | 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM'
>;

/** Nodemailer SMTP transport from config. */
export function createSmtpTransport(config: SmtpConfig): MailTransport {
  const auth =
    config.SMTP_USER !== undefined
      ? { user: config.SMTP_USER, pass: config.SMTP_PASS ?? '' }
      : undefined;
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    // 465 = implicit TLS; otherwise STARTTLS when offered.
    secure: config.SMTP_PORT === 465,
    // SECURITY: codes are secrets — in production refuse to send without TLS (TRD §12.2).
    requireTLS: config.NODE_ENV === 'production',
    auth,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    // Never let Nodemailer log message contents (they contain codes).
    logger: false,
    debug: false,
  });
}

export function createMailer(
  config: SmtpConfig,
  transport: MailTransport = createSmtpTransport(config),
): Mailer {
  return {
    async send(mail) {
      await transport.sendMail({
        from: config.SMTP_FROM,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
    },
  };
}

/** Render the template for `purpose` and send it. */
export async function sendCodeEmail(
  mailer: Mailer,
  to: string,
  purpose: EmailCodePurpose,
  code: string,
): Promise<void> {
  await mailer.send({ to, ...renderCodeEmail(purpose, code) });
}
