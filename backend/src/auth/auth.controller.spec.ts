import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import { AuthController, requestContextOf } from './auth.controller';
import type { AuthService } from './auth.service';

const USER: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };

function setup() {
  const auth = {
    login: jest.fn(async () => ({ token: 't' })),
    verifyMfa: jest.fn(async () => ({ token: 't' })),
    resendMfa: jest.fn(async () => ({ mfaRequired: true })),
    logout: jest.fn(async () => undefined),
    forceLogout: jest.fn(async () => ({ revokedSessions: 0 })),
  };
  const controller = new AuthController(auth as unknown as AuthService);
  const req = (extra: Partial<AuthenticatedRequest> = {}) =>
    ({
      ip: '198.51.100.4',
      headers: { 'user-agent': 'UA/1' },
      ...extra,
    }) as unknown as AuthenticatedRequest;
  return { auth, controller, req };
}

describe('AuthController', () => {
  describe('POST /auth/login validation', () => {
    it('passes the trimmed body and request context to the service', async () => {
      const t = setup();
      await t.controller.login(
        { employeeCode: '  T-HQ-01 ', password: ' pw ', device: 'Pixel' },
        t.req() as Request,
      );
      expect(t.auth.login).toHaveBeenCalledWith(
        { employeeCode: 'T-HQ-01', password: ' pw ', device: 'Pixel' },
        { ip: '198.51.100.4', userAgent: 'UA/1' },
      );
    });

    it.each([
      ['empty body', {}],
      ['not an object', 'x'],
      ['blank code', { employeeCode: '   ', password: 'pw' }],
      ['empty password', { employeeCode: 'A', password: '' }],
      ['code too long (65)', { employeeCode: 'A'.repeat(65), password: 'pw' }],
      ['password too long (257)', { employeeCode: 'A', password: 'p'.repeat(257) }],
      ['device too long (101)', { employeeCode: 'A', password: 'pw', device: 'd'.repeat(101) }],
      ['unknown field', { employeeCode: 'A', password: 'pw', role: 'hq_admin' }],
      ['password not a string', { employeeCode: 'A', password: 123 }],
    ])('%s → 400, service not called', async (_label, body) => {
      const t = setup();
      await expect(t.controller.login(body, t.req() as Request)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(t.auth.login).not.toHaveBeenCalled();
    });

    it('accepts the bounds (code 64, password 256, device 100)', async () => {
      const t = setup();
      await t.controller.login(
        { employeeCode: 'A'.repeat(64), password: 'p'.repeat(256), device: 'd'.repeat(100) },
        t.req() as Request,
      );
      expect(t.auth.login).toHaveBeenCalledTimes(1);
    });

    it('does not echo the password in the validation message', async () => {
      const t = setup();
      const err = await t.controller
        .login({ employeeCode: '', password: 'Typed-Secret' }, t.req() as Request)
        .catch((e: BadRequestException) => e);
      expect(JSON.stringify((err as BadRequestException).getResponse())).not.toContain(
        'Typed-Secret',
      );
    });
  });

  describe('POST /auth/mfa/verify and /auth/mfa/resend validation', () => {
    const ID = 'c'.repeat(43);

    it('verify passes the parsed body and request context to the service', async () => {
      const t = setup();
      await t.controller.verifyMfa(
        { challengeId: ID, code: '012345', rememberDevice: true, device: ' Pixel ' },
        t.req() as Request,
      );
      expect(t.auth.verifyMfa).toHaveBeenCalledWith(
        { challengeId: ID, code: '012345', rememberDevice: true, device: 'Pixel' },
        { ip: '198.51.100.4', userAgent: 'UA/1' },
      );
    });

    it.each([
      ['missing code', { challengeId: ID }],
      ['5-digit code', { challengeId: ID, code: '12345' }],
      ['code with letters', { challengeId: ID, code: 'abcdef' }],
      ['challenge too long', { challengeId: 'c'.repeat(129), code: '123456' }],
      ['unknown field', { challengeId: ID, code: '123456', userId: 'x' }],
    ])('verify: %s → 400 without echoing the code, service not called', async (_label, body) => {
      const t = setup();
      const err = await t.controller
        .verifyMfa(body, t.req() as Request)
        .catch((e: BadRequestException) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const message = JSON.stringify((err as BadRequestException).getResponse());
      if ('code' in body) expect(message).not.toContain(String(body.code));
      expect(t.auth.verifyMfa).not.toHaveBeenCalled();
    });

    it('resend passes the challenge and context; invalid body → 400', async () => {
      const t = setup();
      await t.controller.resendMfa({ challengeId: ID }, t.req() as Request);
      expect(t.auth.resendMfa).toHaveBeenCalledWith(
        { challengeId: ID },
        { ip: '198.51.100.4', userAgent: 'UA/1' },
      );
      await expect(t.controller.resendMfa({}, t.req() as Request)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(t.auth.resendMfa).toHaveBeenCalledTimes(1);
    });
  });

  it('logout revokes the session token attached by the resolver', async () => {
    const t = setup();
    await t.controller.logout(USER, t.req({ sessionToken: 'tok' }));
    expect(t.auth.logout).toHaveBeenCalledWith('tok', USER, {
      ip: '198.51.100.4',
      userAgent: 'UA/1',
    });
  });

  it('logout without a session token → 401', async () => {
    const t = setup();
    await expect(t.controller.logout(USER, t.req())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(t.auth.logout).not.toHaveBeenCalled();
  });

  it('force-logout forwards actor, id and context', async () => {
    const t = setup();
    await t.controller.forceLogout('id-1', USER, t.req() as Request);
    expect(t.auth.forceLogout).toHaveBeenCalledWith(USER, 'id-1', {
      ip: '198.51.100.4',
      userAgent: 'UA/1',
    });
  });

  it('requestContextOf ignores X-Forwarded-For and handles missing values', () => {
    const req = { ip: undefined, headers: { 'x-forwarded-for': '1.1.1.1' } } as unknown as Request;
    expect(requestContextOf(req)).toEqual({ ip: null, userAgent: null });
  });
});
