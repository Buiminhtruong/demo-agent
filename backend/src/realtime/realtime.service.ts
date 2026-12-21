import { Injectable, Logger } from '@nestjs/common';
import type {
  RealtimeEnvelope,
  RealtimeLoggedEvent,
  RealtimePayloads,
  SessionRevokedReason,
} from '@shisetsu/shared';
import type { Server } from 'socket.io';
import { RealtimeEventLog } from './event-log';

export const userRoom = (userId: string): string => `user:${userId}`;
export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;

/**
 * Publish API of the realtime connection, usable from any module. Works across server instances
 * through the Redis adapter. The Socket.IO server is attached by the gateway at start-up.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  constructor(private readonly log: RealtimeEventLog) {}

  attach(server: Server): void {
    this.server = server;
  }

  /** The Socket.IO server (null before the gateway started, e.g. in unit tests). */
  get io(): Server | null {
    return this.server;
  }

  /**
   * Sends an event to every connected device of a user (all server instances). The event is
   * numbered and logged first so a device that is offline gets it on reconnect.
   * Never throws: the caller's change is already saved; returns null when Redis failed.
   */
  async emitToUser<E extends RealtimeLoggedEvent>(
    userId: string,
    event: E,
    data: RealtimePayloads[E],
  ): Promise<RealtimeEnvelope<E> | null> {
    try {
      const envelope = await this.log.append(userId, event, data);
      this.server?.to(userRoom(userId)).emit(event, envelope);
      return envelope;
    } catch {
      this.logger.warn(`Realtime event ${event} could not be sent`);
      return null;
    }
  }

  /**
   * Cuts the realtime connections of revoked sessions on every server instance: they get
   * `session:revoked` and are disconnected. Call only AFTER the revoking transaction committed.
   * Never throws. A failed Redis publish (async) is caught by the adapter's safe publisher; the
   * sockets of this instance are closed without Redis, and the periodic re-check of each socket
   * is the safety net for the others.
   */
  revokeSessions(sessionIds: string[], reason: SessionRevokedReason): void {
    if (!this.server || sessionIds.length === 0) return;
    const rooms = sessionIds.map(sessionRoom);
    try {
      this.server.to(rooms).emit('session:revoked', { reason });
      // The Redis adapter only publishes a disconnect request: close the local sockets directly.
      this.server.local.in(rooms).disconnectSockets(true);
      this.server.in(rooms).disconnectSockets(true);
    } catch {
      this.logger.warn('Realtime disconnect of revoked sessions failed');
    }
  }
}
