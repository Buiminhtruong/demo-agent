import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CURRENT_USER_RESOLVER, NullCurrentUserResolver } from './current-user';
import { PermissionsController } from './permissions.controller';
import { PermissionsGuard } from './permissions.guard';
import { PermissionsService } from './permissions.service';
import { SettingsService } from './settings.service';

/** Đăng ký guard toàn cục (từ chối mặc định) cho MỌI route của app, kể cả module thêm sau. */
@Module({
  controllers: [PermissionsController],
  providers: [
    PermissionsService,
    SettingsService,
    { provide: CURRENT_USER_RESOLVER, useClass: NullCurrentUserResolver },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [PermissionsService, SettingsService],
})
export class PermissionsModule {}
