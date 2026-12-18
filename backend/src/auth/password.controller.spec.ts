import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ERROR_CODES } from '@shisetsu/shared';
import { AppException } from '../common/errors/app-exception';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import { PasswordController } from './password.controller';
import type { PasswordService } from './password.service';

const USER: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };
const TOKEN = 't'.repeat(43);

function setup() {
  const passwords = {
    requestReset: jest.fn(async () => undefined),
    confirmReset: jest.fn(async () => undefined),
    changePassword: jest.fn(async () => undefined),
    issueTemporaryPassword: jest.fn(async () => ({ temporaryPassword: 'x', expiresAt: 'y' })),
  };
  const controller = new PasswordController(passwords as unknown as PasswordService);
  const req = (extra: Partial<AuthenticatedRequest> = {}) =>
    ({ ip: '198.51.100.4', headers: { 'user-agent': 'UA/1' }, ...extra }) as AuthenticatedRequest;
  return { passwords, controller, req };
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (e: unknown) => e,
  );
}

describe('PasswordController', () => {
  it('reset request → { accepted: true } and the trimmed body goes to the service', async () => {
    const t = setup();
    await expect(
      t.controller.requestReset({ employeeCode: ' S-00012 ', device: 'Pixel' }, t.req()),
    ).resolves.toEqual({ accepted: true });
    expect(t.passwords.requestReset).toHaveBeenCalledWith(
      { employeeCode: 'S-00012', device: 'Pixel' },
      { ip: '198.51.100.4', userAgent: 'UA/1' },
    );
  });

  it('reset request without a code → 400 VALIDATION', async () => {
    const t = setup();
    expect(await errorOf(t.controller.requestReset({}, t.req()))).toBeInstanceOf(
      BadRequestException,
    );
    expect(t.passwords.requestReset).not.toHaveBeenCalled();
  });

  it.each([
    ['too short', 'Ab1!'],
    ['two kinds only', 'abcdefgh12'],
    ['over 128 chars', `Aa1${'x'.repeat(126)}`],
  ])(
    'confirm with a weak password (%s) → 400 PASSWORD_TOO_WEAK, service not called',
    async (_l, pw) => {
      const t = setup();
      const err = await errorOf(
        t.controller.confirmReset({ token: TOKEN, newPassword: pw }, t.req()),
      );
      expect(err).toBeInstanceOf(AppException);
      expect((err as AppException).code).toBe(ERROR_CODES.PASSWORD_TOO_WEAK);
      expect((err as AppException).getStatus()).toBe(400);
      expect(t.passwords.confirmReset).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['missing token', { newPassword: 'Abcdef12' }],
    ['missing new password', { token: TOKEN }],
    ['new password not a string', { token: TOKEN, newPassword: 12345678 }],
    ['weak password and an unknown field', { token: TOKEN, newPassword: 'abc', admin: true }],
  ])('confirm with %s → 400 VALIDATION', async (_label, body) => {
    const t = setup();
    const err = await errorOf(t.controller.confirmReset(body, t.req()));
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err).not.toBeInstanceOf(AppException);
    expect(t.passwords.confirmReset).not.toHaveBeenCalled();
  });

  it('never echoes the typed password in validation errors', async () => {
    const t = setup();
    const err = (await errorOf(
      t.controller.change(
        { currentPassword: 'Typed-Secret-1', newPassword: 1 },
        USER,
        t.req({
          sessionToken: 's',
        }),
      ),
    )) as BadRequestException;
    expect(JSON.stringify(err.getResponse())).not.toContain('Typed-Secret-1');
  });

  it('change passes user, session token and body to the service', async () => {
    const t = setup();
    await t.controller.change(
      { currentPassword: 'old', newPassword: 'Abcdef12' },
      USER,
      t.req({ sessionToken: 'session-1' }),
    );
    expect(t.passwords.changePassword).toHaveBeenCalledWith(
      USER,
      'session-1',
      { currentPassword: 'old', newPassword: 'Abcdef12' },
      { ip: '198.51.100.4', userAgent: 'UA/1' },
    );
  });

  it('change without a session token → 401', async () => {
    const t = setup();
    expect(
      await errorOf(
        t.controller.change({ currentPassword: 'old', newPassword: 'Abcdef12' }, USER, t.req()),
      ),
    ).toBeInstanceOf(UnauthorizedException);
  });

  it('temporary password passes actor and id to the service', async () => {
    const t = setup();
    await expect(t.controller.issueTemporaryPassword('id-1', USER, t.req())).resolves.toEqual({
      temporaryPassword: 'x',
      expiresAt: 'y',
    });
    expect(t.passwords.issueTemporaryPassword).toHaveBeenCalledWith(USER, 'id-1', {
      ip: '198.51.100.4',
      userAgent: 'UA/1',
    });
  });
});
