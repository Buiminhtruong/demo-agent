import { Module } from '@nestjs/common';
import { SessionsModule } from '../auth/sessions.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { UsersService } from './users.service';

/** No HTTP API yet (admin screens come in later tickets); UsersService is used by later modules. */
@Module({
  imports: [PermissionsModule, SessionsModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
