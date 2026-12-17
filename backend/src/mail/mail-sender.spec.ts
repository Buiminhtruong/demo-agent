import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { MailConfig } from '../common/config/app-config';
import { SMTP_TIMEOUT_MS, SmtpMailSender, smtpTransportOptions } from './mail-sender';

const MESSAGE = { to: 'taro@example.com', subject: 'Code', text: 'Your code: 123456' };

describe('SmtpMailSender', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sends from the configured address with the given recipient, subject and text', async () => {
    const transport = { sendMail: jest.fn().mockResolvedValue({ messageId: 'x' }) };
    await new SmtpMailSender('no-reply@shisetsu.local', transport).send(MESSAGE);
    expect(transport.sendMail).toHaveBeenCalledWith({
      from: 'no-reply@shisetsu.local',
      to: 'taro@example.com',
      subject: 'Code',
      text: 'Your code: 123456',
    });
  });

  it('SMTP failure → 503 ServiceUnavailableException; the log has no address, subject or body', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const error = Object.assign(new Error('connect ECONNREFUSED for taro@example.com 123456'), {
      code: 'ECONNECTION',
    });
    const transport = { sendMail: jest.fn().mockRejectedValue(error) };
    const sending = new SmtpMailSender('no-reply@shisetsu.local', transport).send(MESSAGE);
    await expect(sending).rejects.toBeInstanceOf(ServiceUnavailableException);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('ECONNECTION');
    expect(logged).not.toContain('taro@example.com');
    expect(logged).not.toContain('123456');
    expect(logged).not.toContain('Code');
  });
});

describe('smtpTransportOptions', () => {
  const base: MailConfig = {
    host: 'localhost',
    port: 1025,
    secure: false,
    auth: null,
    from: 'no-reply@shisetsu.local',
  };

  it('has no auth for Mailpit and always sets timeouts', () => {
    expect(smtpTransportOptions(base)).toEqual({
      host: 'localhost',
      port: 1025,
      secure: false,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  });

  it('passes the SMTP login (SES)', () => {
    const options = smtpTransportOptions({
      ...base,
      port: 465,
      secure: true,
      auth: { user: 'u', pass: 'p' },
    });
    expect(options).toMatchObject({ port: 465, secure: true, auth: { user: 'u', pass: 'p' } });
  });
});
