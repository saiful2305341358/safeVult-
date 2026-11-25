/**
 * Email templates for one-time codes (plan step 1.5, Schema §5). Plain text + minimal HTML,
 * the code shown large, an expiry note, and **no links** (nothing to phish or click; the user
 * types the code into the extension).
 */
import { AUTH, type EmailCodePurpose } from '@securevault/shared';
import { CODE_PATTERN } from '../lib/codes.js';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const EXPIRY_MINUTES = AUTH.codeLifetimeMs / 60_000;
const EXPIRY_LINE = `This code expires in ${String(EXPIRY_MINUTES)} minutes.`;
const IGNORE_LINE = "If you didn't request this, you can ignore this email.";

interface TemplateCopy {
  /** The code is never in the subject: subjects show up in notifications and mail logs. */
  subject: string;
  heading: string;
  intro: string;
  /** Optional extra paragraph after the expiry line. */
  note?: string;
}

const COPY: Record<EmailCodePurpose, TemplateCopy> = {
  verify_email: {
    subject: 'Your SecureVault verification code',
    heading: 'Verify your email',
    intro: 'Enter this code in SecureVault to verify your email address:',
  },
  reset_password: {
    subject: 'Reset your SecureVault account password',
    heading: 'Reset your account password',
    intro: 'Enter this code in SecureVault to reset your account password:',
    note: 'This resets your account password only. Your Master Password and saved logins are not affected.',
  },
  recover_vault: {
    subject: 'Recover your SecureVault vault',
    heading: 'Recover your vault',
    intro: 'Enter this code in SecureVault to start recovering your vault:',
    note: 'You will also need your Recovery Key. SecureVault cannot recover your vault without it.',
  },
};

// Email clients ignore external CSS; inline styles use the light-theme values from
// docs/03_UI_Spec.md §1.1 (--color-text, --color-text-muted, --color-surface-2, --color-border).
const STYLE = {
  body: 'margin:0;padding:24px;background:#FFFFFF;color:#0F172A;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:14px;line-height:20px;',
  heading: 'margin:0 0 16px;font-size:20px;line-height:28px;font-weight:600;',
  para: 'margin:0 0 16px;',
  code: 'margin:0 0 16px;padding:12px 16px;display:inline-block;background:#F1F5F9;border:1px solid #E2E8F0;border-radius:6px;font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;font-size:32px;line-height:40px;font-weight:600;letter-spacing:0.2em;',
  muted: 'margin:0 0 16px;color:#475569;font-size:13px;line-height:18px;',
} as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Render the email for a purpose. Throws on anything but a 6-digit code (defence in depth). */
export function renderCodeEmail(purpose: EmailCodePurpose, code: string): RenderedEmail {
  if (!CODE_PATTERN.test(code)) throw new RangeError('Email code must be exactly 6 digits.');
  const copy = COPY[purpose];

  const text = [
    copy.heading,
    '',
    copy.intro,
    '',
    `    ${code}`,
    '',
    EXPIRY_LINE,
    ...(copy.note === undefined ? [] : ['', copy.note]),
    '',
    IGNORE_LINE,
    '',
    '— SecureVault',
    '',
  ].join('\n');

  const p = (style: string, content: string): string =>
    `<p style="${style}">${escapeHtml(content)}</p>`;
  const html = [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(copy.subject)}</title></head>`,
    `<body style="${STYLE.body}">`,
    `<h1 style="${STYLE.heading}">${escapeHtml(copy.heading)}</h1>`,
    p(STYLE.para, copy.intro),
    `<p style="${STYLE.code}" aria-label="Your code">${escapeHtml(code)}</p>`,
    p(STYLE.para, EXPIRY_LINE),
    ...(copy.note === undefined ? [] : [p(STYLE.para, copy.note)]),
    p(STYLE.muted, IGNORE_LINE),
    p(STYLE.muted, '— SecureVault'),
    '</body></html>',
  ].join('\n');

  return { subject: copy.subject, text, html };
}
