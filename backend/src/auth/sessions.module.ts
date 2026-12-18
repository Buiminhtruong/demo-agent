import { Module } from '@nestjs/common';
import { SessionsService } from './sessions.service';
import { TrustedDevicesService } from './trusted-devices.service';

/**
 * Separate from AuthModule so PermissionsModule (sessions) and UsersModule (revoking on lock)
 * can use these without a circular import.
 */
@Module({
  providers: [SessionsService, TrustedDevicesService],
  exports: [SessionsService, TrustedDevicesService],
})
export class SessionsModule {}
