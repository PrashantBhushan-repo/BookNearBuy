import type { WorkerEnv } from '@booknearbuy/server';
import type { SendEmailJob } from '@booknearbuy/shared';
import nodemailer from 'nodemailer';

/** What the worker needs from an email service. Tests use an in-memory one. */
export interface Mailer {
  send(email: SendEmailJob): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** SMTP: Mailpit locally (catches everything), a real provider in production. */
export function createSmtpMailer(env: WorkerEnv): Mailer {
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 10_000,
  });
  return {
    async send(email) {
      await transport.sendMail({
        from: env.MAIL_FROM,
        to: email.to,
        subject: email.subject,
        text: email.text,
      });
    },
  };
}
