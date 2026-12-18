import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  passwordChangeSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  type PasswordResetRequestResponse,
  type TemporaryPasswordResponse,
} from '@shisetsu/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { passwordTooWeak } from '../common/errors/app-exception';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import {
  AllowPasswordChangeRequired,
  CurrentUser,
  Public,
  RequirePermission,
} from '../permissions/decorators';
import { parseBody, requestContextOf } from './auth.controller';
import { PasswordService } from './password.service';

/**
 * Like `parseBody`, but a body that is only wrong because the new password breaks the policy
 * gets 400 PASSWORD_TOO_WEAK (the app shows the policy). Never echoes typed values.
 */
export function parseNewPasswordBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    const onlyPolicy = issues.every(
      (i) => i.path[0] === 'newPassword' && i.code !== 'invalid_type',
    );
    if (onlyPolicy) throw passwordTooWeak();
  }
  return parseBody(schema, body);
}

@Controller()
export class PasswordController {
  constructor(private readonly passwords: PasswordService) {}

  /** Forgotten password: emails a reset link. Always the same 202, whatever the code. */
  @Post('auth/password-reset/request')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  async requestReset(
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<PasswordResetRequestResponse> {
    await this.passwords.requestReset(
      parseBody(passwordResetRequestSchema, body),
      requestContextOf(req),
    );
    return { accepted: true };
  }

  /** Sets a new password with the token of the emailed link. */
  @Post('auth/password-reset/confirm')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirmReset(@Body() body: unknown, @Req() req: Request): Promise<void> {
    await this.passwords.confirmReset(
      parseNewPasswordBody(passwordResetConfirmSchema, body),
      requestContextOf(req),
    );
  }

  /** Changes the caller's own password (also allowed while a temporary password is in use). */
  @Post('auth/password/change')
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.NO_CONTENT)
  async change(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    if (!req.sessionToken) throw new UnauthorizedException('Authentication required');
    await this.passwords.changePassword(
      user,
      req.sessionToken,
      parseNewPasswordBody(passwordChangeSchema, body),
      requestContextOf(req),
    );
  }

  /** Issues a temporary password to an employee (shown once; never cached). */
  @Post('users/:id/temporary-password')
  @RequirePermission('account.manage')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async issueTemporaryPassword(
    @Param('id') id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<TemporaryPasswordResponse> {
    return this.passwords.issueTemporaryPassword(actor, id, requestContextOf(req));
  }
}
