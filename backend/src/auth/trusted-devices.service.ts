import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { MAX_CLIENT_TOKEN_LENGTH, TRUSTED_DEVICE_DAYS } from '@shisetsu/shared';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { hashToken, type SessionContext } from './sessions.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CreatedTrustedDevice {
  /** Returned to the client once; only its SHA-256 is stored. */
  token: string;
  expiresAt: Date;
}

/**
 * Devices remembered after a verified two-step code: skip the code until `expires_at`
 * (creation + TRUSTED_DEVICE_DAYS, never extended). Revoked when the account gets locked.
 */
@Injectable()
export class TrustedDevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    userId: string,
    ctx: SessionContext,
    tx?: Prisma.TransactionClient,
    now: Date = new Date(),
  ): Promise<CreatedTrustedDevice> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + TRUSTED_DEVICE_DAYS * DAY_MS);
    await (tx ?? this.prisma).trustedDevice.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        device: ctx.device,
        ip: ctx.ip,
        createdAt: now,
        lastUsedAt: now,
        expiresAt,
      },
    });
    return { token, expiresAt };
  }

  /**
   * Uses a remembered device: true only when the token belongs to `userId`, is not revoked and
   * not expired; then `last_used_at` is refreshed (the expiry is NOT extended). One conditional
   * UPDATE, so a device revoked meanwhile is never accepted.
   */
  async use(userId: string, token: string, now: Date = new Date()): Promise<boolean> {
    if (!token || token.length > MAX_CLIENT_TOKEN_LENGTH) return false;
    const { count } = await this.prisma.trustedDevice.updateMany({
      where: { tokenHash: hashToken(token), userId, revokedAt: null, expiresAt: { gt: now } },
      data: { lastUsedAt: now },
    });
    return count === 1;
  }

  /** Revokes every live remembered device of a user; returns how many. */
  async revokeAllForUser(
    userId: string,
    tx?: Prisma.TransactionClient,
    now: Date = new Date(),
  ): Promise<number> {
    const { count } = await (tx ?? this.prisma).trustedDevice.updateMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    return count;
  }
}
