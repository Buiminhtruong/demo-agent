import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PermissionAction } from '@shisetsu/shared';
import {
  AuthenticatedRequest,
  CURRENT_USER_RESOLVER,
  type CurrentUserResolver,
} from './current-user';
import { IS_PUBLIC_KEY, REQUIRED_PERMISSION_KEY } from './decorators';
import { PermissionsService } from './permissions.service';

/**
 * Guard toàn cục, TỪ CHỐI MẶC ĐỊNH: route không có `@Public()` thì phải có người dùng đã xác thực
 * (401 nếu không); route có `@RequirePermission(action)` thì phải có quyền đó (403 nếu không).
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(CURRENT_USER_RESOLVER) private readonly resolver: CurrentUserResolver,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const action = this.reflector.getAllAndOverride<PermissionAction | undefined>(
      REQUIRED_PERMISSION_KEY,
      targets,
    );
    // Có yêu cầu quyền thì KHÔNG bao giờ coi là public (vd @Public() trên controller).
    if (!action && this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.resolver.resolve(req);
    if (!user) throw new UnauthorizedException('Authentication required');
    req.user = user;

    if (action && !(await this.permissions.hasAction(user, action))) {
      throw new ForbiddenException('Permission denied');
    }
    return true;
  }
}
