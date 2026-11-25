/**
 * Outgoing mail contract. The SMTP (Nodemailer) implementation and templates arrive in plan
 * step 1.5; tests inject an in-memory mailer (`test/helpers.ts`).
 */
export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(mail: OutgoingMail): Promise<void>;
}
