import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionAction } from '@shisetsu/shared';
import type { AuthenticatedRequest, AuthUser } from './current-user';

export const IS_PUBLIC_KEY = 'permissions:isPublic';
export const REQUIRED_PERMISSION_KEY = 'permissions:required';
export const ALLOW_PASSWORD_CHANGE_REQUIRED_KEY = 'permissions:allowPasswordChangeRequired';

/** Route (or controller) that needs no login. By default every route needs one. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Route that needs `action` in at least one scope; for a per-object scope check call `can()` in
 * the service.
 */
export const RequirePermission = (action: PermissionAction) =>
  SetMetadata(REQUIRED_PERMISSION_KEY, action);

/**
 * Route still usable by a user who logged in with a temporary password and has not changed it
 * yet (password change, logout). Every other logged-in route answers 403 PASSWORD_CHANGE_REQUIRED.
 */
export const AllowPasswordChangeRequired = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, true);

/** The caller, already authenticated by the guard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    return req.user as AuthUser;
  },
);
