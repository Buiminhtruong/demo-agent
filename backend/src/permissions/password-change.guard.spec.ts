import { Controller, ExecutionContext, Get, Post } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@shisetsu/shared';
import { AppException } from '../common/errors/app-exception';
import type { AuthUser } from './current-user';
import { AllowPasswordChangeRequired, Public } from './decorators';
import { PasswordChangeGuard } from './password-change.guard';

@Controller('x')
class SampleController {
  @Get('other')
  other(): void {}

  @AllowPasswordChangeRequired()
  @Post('change')
  change(): void {}

  @Public()
  @Get('public')
  open(): void {}
}

@AllowPasswordChangeRequired()
@Controller('y')
class AllowedController {
  @Get()
  any(): void {}
}

const base: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };
const mustChange: AuthUser = { ...base, passwordChangeRequired: true };

function contextFor(cls: object, handler: (...a: never[]) => unknown, user?: AuthUser) {
  return {
    getClass: () => cls,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const guard = new PasswordChangeGuard(new Reflector());
const proto = SampleController.prototype;

describe('PasswordChangeGuard', () => {
  it('user who must change the password → 403 PASSWORD_CHANGE_REQUIRED on other routes', () => {
    let err: unknown = null;
    try {
      guard.canActivate(contextFor(SampleController, proto.other, mustChange));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppException);
    expect((err as AppException).getStatus()).toBe(403);
    expect((err as AppException).code).toBe(ERROR_CODES.PASSWORD_CHANGE_REQUIRED);
  });

  it('allows a route marked @AllowPasswordChangeRequired()', () => {
    expect(guard.canActivate(contextFor(SampleController, proto.change, mustChange))).toBe(true);
  });

  it('allows every route of a marked controller', () => {
    const ctx = contextFor(AllowedController, AllowedController.prototype.any, mustChange);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it.each([
    ['flag false', { ...base, passwordChangeRequired: false }],
    ['flag absent', base],
  ])('normal user (%s) → allowed', (_label, user) => {
    expect(guard.canActivate(contextFor(SampleController, proto.other, user))).toBe(true);
  });

  it('public route without a user → allowed', () => {
    expect(guard.canActivate(contextFor(SampleController, proto.open))).toBe(true);
  });
});
