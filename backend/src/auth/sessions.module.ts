import { Module } from '@nestjs/common';
import { SessionsService } from './sessions.service';

/** Separate from AuthModule so PermissionsModule can use sessions without a circular import. */
@Module({
  providers: [SessionsService],
  exports: [SessionsService],
})
export class SessionsModule {}
