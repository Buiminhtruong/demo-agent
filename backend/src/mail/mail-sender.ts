import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { MailConfig } from '../common/config/app-config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends one email. Throws ServiceUnavailableException when the mail server cannot take it.
 * Implementations never log the subject, the body or the recipient (bodies carry codes).
 */
export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

/** The part of a nodemailer transporter we use (injectable for tests). */
export interface MailTransport {
  sendMail(options: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

export const SMTP_TIMEOUT_MS = 10_000;

/** nodemailer SMTP options from the config (Mailpit in dev, Amazon SES SMTP in production). */
export function smtpTransportOptions(mail: MailConfig) {
  return {
    host: mail.host,
    port: mail.port,
    secure: mail.secure,
    ...(mail.auth ? { auth: { user: mail.auth.user, pass: mail.auth.pass } } : {}),
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  };
}

/** MailSender over SMTP (nodemailer). */
export class SmtpMailSender implements MailSender {
  private readonly logger = new Logger(SmtpMailSender.name);

  constructor(
    private readonly from: string,
    private readonly transport: MailTransport,
  ) {}

  async send({ to, subject, text }: MailMessage): Promise<void> {
    try {
      await this.transport.sendMail({ from: this.from, to, subject, text });
    } catch (err) {
      // Error class and SMTP code only: messages may quote the recipient or the server reply.
      const name = err instanceof Error ? err.name : 'unknown';
      const code = (err as { code?: unknown } | null)?.code;
      this.logger.warn(
        `Sending mail failed (${name}${typeof code === 'string' ? ` ${code}` : ''})`,
      );
      throw new ServiceUnavailableException('Mail service unavailable');
    }
  }
}
