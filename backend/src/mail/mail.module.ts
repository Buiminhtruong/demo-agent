import { Module } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { MAIL_SENDER, SmtpMailSender, smtpTransportOptions } from './mail-sender';

/** Provides MAIL_SENDER (SMTP). The transport connects lazily, on the first email. */
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      useFactory: (config: AppConfig) =>
        new SmtpMailSender(config.mail.from, createTransport(smtpTransportOptions(config.mail))),
      inject: [APP_CONFIG],
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
