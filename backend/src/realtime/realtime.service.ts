import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

export const userRoom = (userId: string): string => `user:${userId}`;
export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;

/**
 * Publish API of the realtime connection, usable from any module. Works across server instances
 * through the Redis adapter. The Socket.IO server is attached by the gateway at start-up.
 */
@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  attach(server: Server): void {
    this.server = server;
  }

  /** The Socket.IO server (null before the gateway started, e.g. in unit tests). */
  get io(): Server | null {
    return this.server;
  }
}
