import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionAction } from '@shisetsu/shared';
import type { AuthenticatedRequest, AuthUser } from './current-user';

export const IS_PUBLIC_KEY = 'permissions:isPublic';
export const REQUIRED_PERMISSION_KEY = 'permissions:required';

/** Route (hoặc controller) không cần đăng nhập. Mặc định mọi route đều cần. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Route cần quyền `action` ở ít nhất một phạm vi; kiểm phạm vi theo đối tượng thì gọi `can()` trong service. */
export const RequirePermission = (action: PermissionAction) =>
  SetMetadata(REQUIRED_PERMISSION_KEY, action);

/** Người gọi đã được guard xác thực. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    return req.user as AuthUser;
  },
);
