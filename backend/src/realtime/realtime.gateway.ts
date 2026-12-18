import { Inject, Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import { ERROR_CODES, REALTIME_RECHECK_SECONDS } from '@shisetsu/shared';
import type { Server, Socket } from 'socket.io';
import type { AuthUser } from '../permissions/current-user';
import { RealtimeAuthenticator, RealtimeAuthError } from './realtime-auth';
import { RealtimeService, sessionRoom, userRoom } from './realtime.service';

/** DI token: milliseconds between two re-checks of a connected socket (tests use less). */
export const REALTIME_RECHECK_MS = Symbol('REALTIME_RECHECK_MS');
export const DEFAULT_REALTIME_RECHECK_MS = REALTIME_RECHECK_SECONDS * 1000;

/** What a socket carries (`socket.data`); no token here — it can be read by other instances. */
export interface RealtimeSocketData {
  user: AuthUser;
  sessionId: string;
  lastEventId?: number;
}

type RealtimeSocket = Socket<
  Record<string, never>,
  Record<string, (...args: unknown[]) => void>,
  Record<string, never>,
  RealtimeSocketData
>;

/**
 * The app's realtime connection. The handshake (`auth: { token, lastEventId? }`) is checked
 * before the connection is accepted; then the socket joins its user room and session room.
 * Each socket re-checks its session periodically and before every client → server event.
 */
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);
  /** Session token per socket, in memory only. */
  private readonly tokens = new WeakMap<Socket, string>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly auth: RealtimeAuthenticator,
    private readonly realtime: RealtimeService,
    @Inject(REALTIME_RECHECK_MS) private readonly recheckMs: number,
  ) {}

  afterInit(server: Server): void {
    this.realtime.attach(server);
    server.use((socket, next) => {
      this.auth.authenticate(socket.handshake.auth).then(
        (identity) => {
          const data: RealtimeSocketData = {
            user: identity.user,
            sessionId: identity.sessionId,
            ...(identity.lastEventId !== undefined ? { lastEventId: identity.lastEventId } : {}),
          };
          socket.data = data;
          this.tokens.set(socket, identity.token);
          next();
        },
        (err: unknown) => {
          next(
            err instanceof RealtimeAuthError ? err : new RealtimeAuthError(ERROR_CODES.INTERNAL),
          );
        },
      );
    });
  }

  async handleConnection(socket: RealtimeSocket): Promise<void> {
    const { user, sessionId } = socket.data;
    await socket.join([userRoom(user.id), sessionRoom(sessionId)]);

    // Every client → server event first re-checks the session.
    socket.use((_packet, next) => {
      void this.recheck(socket).then((alive) => {
        if (alive) next();
      });
    });
    const timer = setInterval(() => void this.recheck(socket), this.recheckMs);
    timer.unref();
    this.timers.set(socket.id, timer);
  }

  handleDisconnect(socket: RealtimeSocket): void {
    const timer = this.timers.get(socket.id);
    if (timer) clearInterval(timer);
    this.timers.delete(socket.id);
    this.tokens.delete(socket);
  }

  /** true = still allowed; false = the socket was told `session:revoked` and disconnected. */
  async recheck(socket: RealtimeSocket): Promise<boolean> {
    if (!socket.connected) return false;
    const token = this.tokens.get(socket);
    let user: AuthUser | null = null;
    if (token) {
      try {
        user = await this.auth.recheck(token, socket.data.sessionId);
      } catch {
        // Database unreachable: keep the connection, the next re-check decides.
        this.logger.warn('Realtime session re-check failed; will retry');
        return true;
      }
    }
    if (!user) {
      socket.emit('session:revoked', { reason: 'session_invalid' });
      socket.disconnect(true);
      return false;
    }
    socket.data.user = user;
    return true;
  }
}
