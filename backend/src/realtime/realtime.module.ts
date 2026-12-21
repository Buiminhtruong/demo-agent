import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { RealtimeEventLog } from './event-log';
import { RealtimeAuthenticator } from './realtime-auth';
import {
  DEFAULT_REALTIME_RECHECK_MS,
  REALTIME_RECHECK_MS,
  RealtimeGateway,
} from './realtime.gateway';
import { RealtimeService } from './realtime.service';

/** Socket.IO gateway + `RealtimeService` (publish API for other modules). Needs RedisModule. */
@Module({
  imports: [PermissionsModule],
  providers: [
    RealtimeAuthenticator,
    RealtimeEventLog,
    RealtimeService,
    RealtimeGateway,
    { provide: REALTIME_RECHECK_MS, useValue: DEFAULT_REALTIME_RECHECK_MS },
  ],
  exports: [RealtimeService],
})
export class RealtimeModule {}
