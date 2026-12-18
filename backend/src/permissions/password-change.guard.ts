import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { passwordChangeRequired } from '../common/errors/app-exception';
import type { AuthenticatedRequest } from './current-user';
import { ALLOW_PASSWORD_CHANGE_REQUIRED_KEY } from './decorators';

/**
 * Global guard registered AFTER PermissionsGuard (which sets `req.user`): a user who logged in
 * with a temporary password gets 403 PASSWORD_CHANGE_REQUIRED on every logged-in route except
 * those marked `@AllowPasswordChangeRequired()`. Public routes have no user and pass.
 */
@Injectable()
export class PasswordChangeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (req.user?.passwordChangeRequired !== true) return true;
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed) return true;
    throw passwordChangeRequired();
  }
}
