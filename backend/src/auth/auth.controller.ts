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
import {
  loginRequestSchema,
  mfaResendRequestSchema,
  mfaVerifyRequestSchema,
  type LoginResponse,
  type MfaChallengeResponse,
  type MfaVerifyResponse,
} from '@shisetsu/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import {
  AllowPasswordChangeRequired,
  CurrentUser,
  Public,
  RequirePermission,
} from '../permissions/decorators';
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

/**
 * Parses a public request body; 400 lists field names and issue codes only, never the typed
 * values (passwords, codes, tokens).
 */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} (${i.code})`);
    throw new BadRequestException(`Invalid fields: ${fields.join(', ')}`);
  }
  return parsed.data;
}

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('auth/login')
  @Public()
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown, @Req() req: Request): Promise<LoginResponse> {
    return this.auth.login(parseBody(loginRequestSchema, body), requestContextOf(req));
  }

  /** Second step: the 6-digit code emailed after the right password. */
  @Post('auth/mfa/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  async verifyMfa(@Body() body: unknown, @Req() req: Request): Promise<MfaVerifyResponse> {
    return this.auth.verifyMfa(parseBody(mfaVerifyRequestSchema, body), requestContextOf(req));
  }

  /** Emails a new code for a pending challenge (60-second cooldown, at most 5 resends). */
  @Post('auth/mfa/resend')
  @Public()
  @HttpCode(HttpStatus.OK)
  async resendMfa(@Body() body: unknown, @Req() req: Request): Promise<MfaChallengeResponse> {
    return this.auth.resendMfa(parseBody(mfaResendRequestSchema, body), requestContextOf(req));
  }

  @Post('auth/logout')
  @AllowPasswordChangeRequired()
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
