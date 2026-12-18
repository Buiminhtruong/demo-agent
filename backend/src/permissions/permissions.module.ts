import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { SessionCurrentUserResolver } from '../auth/session-current-user.resolver';
import { SessionsModule } from '../auth/sessions.module';
import { CURRENT_USER_RESOLVER } from './current-user';
import { PasswordChangeGuard } from './password-change.guard';
import { PermissionsController } from './permissions.controller';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsService } from './permissions.service';
import { ScopeService } from './scope.service';
import { SettingsService } from './settings.service';

/**
 * Registers the global deny-by-default guard for EVERY route of the app, including modules added
 * later. The caller's identity comes only from a backend session (Bearer token). A second global
 * guard blocks users who must change a temporary password first.
 */
@Module({
  imports: [AuditModule, SessionsModule],
  controllers: [PermissionsController],
  providers: [
    PermissionsService,
    ScopeService,
    SettingsService,
    { provide: CURRENT_USER_RESOLVER, useClass: SessionCurrentUserResolver },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // Runs after PermissionsGuard (global guards run in registration order).
    { provide: APP_GUARD, useClass: PasswordChangeGuard },
  ],
  exports: [PermissionsService, ScopeService, SettingsService],
})
export class PermissionsModule {}
