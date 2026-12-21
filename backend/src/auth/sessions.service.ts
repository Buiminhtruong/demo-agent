import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import { PrismaService } from '../common/prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** `last_seen_at` is refreshed at most this often, to avoid one write per request. */
export const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
/** Upper bound of a token string we bother hashing (32 bytes base64url = 43 chars). */
const MAX_TOKEN_LENGTH = 256;

export interface SessionContext {
  device: string | null;
  ip: string | null;
}

export interface CreatedSession {
  /** Returned to the client once; only its SHA-256 is stored. */
  token: string;
  expiresAt: Date;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Backend login sessions: opaque random tokens, stored as SHA-256 hex only. */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async create(
    userId: string,
    ctx: SessionContext,
    tx?: Prisma.TransactionClient,
    now: Date = new Date(),
  ): Promise<CreatedSession> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + this.config.sessionTtlDays * DAY_MS);
    await (tx ?? this.prisma).userSession.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        device: ctx.device,
        ip: ctx.ip,
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
      },
    });
    return { token, expiresAt };
  }

  /** User id of a live session (exists, not revoked, not expired); otherwise null. */
  async findUserIdByToken(token: string, now: Date = new Date()): Promise<string | null> {
    return (await this.findLiveSession(token, now))?.userId ?? null;
  }

  /** Id and user of a live session (exists, not revoked, not expired); otherwise null. */
  async findLiveSession(
    token: string,
    now: Date = new Date(),
  ): Promise<{ id: string; userId: string } | null> {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, userId: true, expiresAt: true, revokedAt: true, lastSeenAt: true },
    });
    if (!session || session.revokedAt !== null || session.expiresAt <= now) return null;

    if (now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_THROTTLE_MS) {
      // Conditional write so concurrent requests do not all update; revoked rows are left alone.
      await this.prisma.userSession.updateMany({
        where: { id: session.id, revokedAt: null, lastSeenAt: session.lastSeenAt },
        data: { lastSeenAt: now },
      });
    }
    return { id: session.id, userId: session.userId };
  }

  /**
   * Revokes one session; returns its id when a live session was revoked, otherwise null.
   * (Ids let the caller cut that session's realtime connections once the change is committed.)
   */
  async revoke(token: string, now: Date = new Date()): Promise<string | null> {
    if (!token || token.length > MAX_TOKEN_LENGTH) return null;
    const rows = await this.prisma.userSession.updateManyAndReturn({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: now },
      select: { id: true },
    });
    return rows[0]?.id ?? null;
  }

  /** Revokes every live session of a user (all devices); returns the revoked session ids. */
  async revokeAllForUser(
    userId: string,
    tx?: Prisma.TransactionClient,
    now: Date = new Date(),
  ): Promise<string[]> {
    const rows = await (tx ?? this.prisma).userSession.updateManyAndReturn({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /** Revokes every live session of a user except the one of `keepToken`; returns their ids. */
  async revokeOthersForUser(
    userId: string,
    keepToken: string,
    tx?: Prisma.TransactionClient,
    now: Date = new Date(),
  ): Promise<string[]> {
    const rows = await (tx ?? this.prisma).userSession.updateManyAndReturn({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
        tokenHash: { not: hashToken(keepToken) },
      },
      data: { revokedAt: now },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }
}
