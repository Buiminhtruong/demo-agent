import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { loginRequestSchema, type LoginResponse } from '@shisetsu/shared';
import type { Request } from 'express';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import { CurrentUser, Public, RequirePermission } from '../permissions/decorators';
import { AuthService, type RequestContext } from './auth.service';

/**
 * Client IP and User-Agent of a request.
 * `req.ip` is the socket address unless Express 'trust proxy' is configured; X-Forwarded-For is
 * deliberately not read here (it is client-controlled). When the API runs behind a reverse proxy,
 * set 'trust proxy' to that proxy so `req.ip` becomes the real client IP.
 */
export function requestContextOf(req: Request): RequestContext {
  const userAgent = req.headers['user-agent'];
  return {
    ip: req.ip ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent : null,
  };
}

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('auth/login')
  @Public()
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown, @Req() req: Request): Promise<LoginResponse> {
    const parsed = loginRequestSchema.safeParse(body);
    if (!parsed.success) {
      // Field names and issue codes only: never echo the typed password.
      const fields = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} (${i.code})`);
      throw new BadRequestException(`Invalid fields: ${fields.join(', ')}`);
    }
    return this.auth.login(parsed.data, requestContextOf(req));
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest): Promise<void> {
    if (!req.sessionToken) throw new UnauthorizedException('Authentication required');
    await this.auth.logout(req.sessionToken, user, requestContextOf(req));
  }

  /** Ends every session of a user on all devices (account managers within their scope). */
  @Post('users/:id/force-logout')
  @RequirePermission('account.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async forceLogout(
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.forceLogout(actor, id, requestContextOf(req));
  }
}
