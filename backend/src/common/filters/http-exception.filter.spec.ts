import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  accountLocked,
  AppException,
  invalidCredentials,
  mfaChallengeExpired,
  mfaCodeInvalid,
  mfaRequired,
  mfaResendTooSoon,
  mfaUnavailable,
} from '../errors/app-exception';
import { HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown) {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }),
  } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0] as number, body: res.json.mock.calls[0][0] };
}

describe('HttpExceptionFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('404 → { code: NOT_FOUND, message }', () => {
    const { status, body } = run(new NotFoundException('Cannot GET /missing'));
    expect(status).toBe(404);
    expect(body).toEqual({ code: 'NOT_FOUND', message: 'Cannot GET /missing' });
  });

  it('400 → VALIDATION, joins a message list into one sentence', () => {
    const { status, body } = run(new BadRequestException(['name is empty', 'code is too long']));
    expect(status).toBe(400);
    expect(body).toEqual({ code: 'VALIDATION', message: 'name is empty, code is too long' });
  });

  it('401 → UNAUTHORIZED, 403 → FORBIDDEN', () => {
    expect(run(new UnauthorizedException()).body.code).toBe('UNAUTHORIZED');
    expect(run(new ForbiddenException()).body.code).toBe('FORBIDDEN');
  });

  it('503 → SERVICE_UNAVAILABLE keeping the message', () => {
    const { status, body } = run(new ServiceUnavailableException('Database unavailable'));
    expect(status).toBe(503);
    expect(body).toEqual({ code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' });
  });

  it('HttpException with another status (e.g. 409) → INTERNAL, keeps the HTTP status', () => {
    const { status, body } = run(new HttpException('Conflict', 409));
    expect(status).toBe(409);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Conflict' });
  });

  it('AppException uses its explicit code instead of the status default', () => {
    expect(run(invalidCredentials())).toEqual({
      status: 401,
      body: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' },
    });
    expect(run(accountLocked())).toEqual({
      status: 403,
      body: { code: 'ACCOUNT_LOCKED', message: 'Account locked' },
    });
    expect(run(mfaRequired())).toEqual({
      status: 403,
      body: { code: 'MFA_REQUIRED', message: 'Multi-factor authentication required' },
    });
    expect(run(new AppException(HttpStatus.CONFLICT, 'VALIDATION', 'x'))).toEqual({
      status: 409,
      body: { code: 'VALIDATION', message: 'x' },
    });
  });

  it('two-step errors: codes, statuses; only the resend error carries details', () => {
    expect(run(mfaCodeInvalid())).toEqual({
      status: 401,
      body: { code: 'MFA_CODE_INVALID', message: 'Invalid verification code' },
    });
    expect(run(mfaChallengeExpired())).toEqual({
      status: 401,
      body: { code: 'MFA_CHALLENGE_EXPIRED', message: 'Verification expired, log in again' },
    });
    expect(run(mfaUnavailable())).toEqual({
      status: 403,
      body: {
        code: 'MFA_UNAVAILABLE',
        message: 'Two-step verification unavailable: no email address',
      },
    });
    expect(run(mfaResendTooSoon(new Date('2026-12-17T03:01:00.000Z')))).toEqual({
      status: 429,
      body: {
        code: 'MFA_RESEND_TOO_SOON',
        message: 'Resend available at 2026-12-17T03:01:00.000Z',
        details: { resendAvailableAt: '2026-12-17T03:01:00.000Z' },
      },
    });
  });

  it('plain error → 500 INTERNAL, leaks neither stack nor original message', () => {
    const { status, body } = run(new Error('secret db password in stack'));
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error' });
    expect(body).not.toHaveProperty('stack');
  });
});
