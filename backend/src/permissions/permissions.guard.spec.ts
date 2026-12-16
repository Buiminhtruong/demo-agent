import {
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser, CurrentUserResolver } from './current-user';
import { Public, RequirePermission } from './decorators';
import { PermissionsGuard } from './permissions.guard';
import type { PermissionsService } from './permissions.service';

@Controller('x')
class SampleController {
  @Public()
  @Get('public')
  open(): void {}

  @Get('authed')
  authed(): void {}

  @RequirePermission('system.manage')
  @Get('admin')
  admin(): void {}
}

@Public()
@Controller('y')
class PublicController {
  @Get()
  any(): void {}
}

@Public()
@Controller('z')
class PublicWithAdminController {
  @RequirePermission('system.manage')
  @Get('admin')
  admin(): void {}
}

const staff: AuthUser = { id: 'u-s', role: 'staff', facilityId: 'f-1', regionId: 'r-1' };

function contextFor(cls: object, handler: (...a: never[]) => unknown, req: object) {
  return {
    getClass: () => cls,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function setup(user: AuthUser | null, allowed = true) {
  const resolve = jest.fn().mockResolvedValue(user);
  const hasAction = jest.fn().mockResolvedValue(allowed);
  const guard = new PermissionsGuard(
    new Reflector(),
    { resolve } as CurrentUserResolver,
    { hasAction } as unknown as PermissionsService,
  );
  return { guard, resolve, hasAction };
}

const proto = SampleController.prototype;

describe('PermissionsGuard (từ chối mặc định)', () => {
  it('@Public() trên hàm → qua, không gọi resolver', async () => {
    const { guard, resolve } = setup(null);
    await expect(guard.canActivate(contextFor(SampleController, proto.open, {}))).resolves.toBe(
      true,
    );
    expect(resolve).not.toHaveBeenCalled();
  });

  it('@Public() trên controller → qua', async () => {
    const { guard } = setup(null);
    const ctx = contextFor(PublicController, PublicController.prototype.any, {});
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('@Public() trên controller KHÔNG bỏ qua @RequirePermission trên hàm: chưa xác thực → 401, thiếu quyền → 403', async () => {
    const handler = PublicWithAdminController.prototype.admin;
    const anon = setup(null);
    await expect(
      anon.guard.canActivate(contextFor(PublicWithAdminController, handler, {})),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const denied = setup(staff, false);
    await expect(
      denied.guard.canActivate(contextFor(PublicWithAdminController, handler, {})),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.hasAction).toHaveBeenCalledWith(staff, 'system.manage');
  });

  it('route không decorator, không có người dùng → 401', async () => {
    const { guard } = setup(null);
    await expect(
      guard.canActivate(contextFor(SampleController, proto.authed, {})),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('route có quyền, không có người dùng → 401 (không kiểm quyền)', async () => {
    const { guard, hasAction } = setup(null);
    await expect(
      guard.canActivate(contextFor(SampleController, proto.admin, {})),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(hasAction).not.toHaveBeenCalled();
  });

  it('route không decorator quyền, đã xác thực → qua và gắn req.user', async () => {
    const { guard, hasAction } = setup(staff);
    const req: { user?: AuthUser } = {};
    await expect(guard.canActivate(contextFor(SampleController, proto.authed, req))).resolves.toBe(
      true,
    );
    expect(req.user).toEqual(staff);
    expect(hasAction).not.toHaveBeenCalled();
  });

  it('thiếu quyền → 403', async () => {
    const { guard, hasAction } = setup(staff, false);
    await expect(
      guard.canActivate(contextFor(SampleController, proto.admin, {})),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(hasAction).toHaveBeenCalledWith(staff, 'system.manage');
  });

  it('đủ quyền → qua', async () => {
    const { guard } = setup(staff, true);
    await expect(guard.canActivate(contextFor(SampleController, proto.admin, {}))).resolves.toBe(
      true,
    );
  });
});
