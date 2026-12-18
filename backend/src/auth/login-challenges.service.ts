import { Injectable } from '@nestjs/common';
import {
  MAX_CLIENT_TOKEN_LENGTH,
  MFA_CODE_TTL_MINUTES,
  MFA_MAX_ATTEMPTS,
  MFA_MAX_RESENDS,
  MFA_RESEND_COOLDOWN_SECONDS,
} from '@shisetsu/shared';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { generateMfaCode, hashMfaCode, newCodeSalt } from './mfa-code';
import { hashToken, type SessionContext } from './sessions.service';

const MINUTE_MS = 60 * 1000;

/** The parts of a login_challenges row the rules look at. */
export interface ChallengeState {
  attempts: number;
  resendCount: number;
  lastSentAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

/** A freshly (re)sent code. `code` goes into the email only: never log or store it. */
export interface SentCode {
  code: string;
  expiresAt: Date;
  resendAvailableAt: Date;
}

export interface CreatedChallenge extends SentCode {
  id: string;
  /** Opaque token for the app; only its SHA-256 is stored. */
  challengeId: string;
}

/** A verify attempt that got one of the MFA_MAX_ATTEMPTS slots. */
export interface ReservedAttempt {
  id: string;
  userId: string;
  codeHash: string;
  codeSalt: string;
  /** Attempts used on the current code, this one included. */
  attempts: number;
}

export const codeExpiryOf = (sentAt: Date): Date =>
  new Date(sentAt.getTime() + MFA_CODE_TTL_MINUTES * MINUTE_MS);

export const resendAvailableAtOf = (lastSentAt: Date): Date =>
  new Date(lastSentAt.getTime() + MFA_RESEND_COOLDOWN_SECONDS * 1000);

/** A code can still be checked: not used, not expired, attempts left. */
export function isChallengeUsable(c: ChallengeState, now: Date): boolean {
  return c.consumedAt === null && c.expiresAt > now && c.attempts < MFA_MAX_ATTEMPTS;
}

/** A new code may be sent for this challenge at some point (cooldown aside). */
export function canEverResend(c: ChallengeState, now: Date): boolean {
  return isChallengeUsable(c, now) && c.resendCount < MFA_MAX_RESENDS;
}

const validToken = (token: string) => Boolean(token) && token.length <= MAX_CLIENT_TOKEN_LENGTH;

/**
 * Storage of pending two-step challenges. Every state change is a single conditional UPDATE,
 * so parallel requests cannot get more attempts than allowed or use one code twice.
 */
@Injectable()
export class LoginChallengesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    userId: string,
    ctx: SessionContext,
    now: Date = new Date(),
  ): Promise<CreatedChallenge> {
    const challengeId = randomBytes(32).toString('base64url');
    const code = generateMfaCode();
    const codeSalt = newCodeSalt();
    const expiresAt = codeExpiryOf(now);
    const row = await this.prisma.loginChallenge.create({
      data: {
        tokenHash: hashToken(challengeId),
        userId,
        codeHash: hashMfaCode(code, codeSalt),
        codeSalt,
        lastSentAt: now,
        expiresAt,
        device: ctx.device,
        ip: ctx.ip,
        createdAt: now,
      },
      select: { id: true },
    });
    return {
      id: row.id,
      challengeId,
      code,
      expiresAt,
      resendAvailableAt: resendAvailableAtOf(now),
    };
  }

  /**
   * Takes one attempt slot BEFORE the code is compared (+1 only while the challenge is usable),
   * so at most MFA_MAX_ATTEMPTS comparisons happen per sent code even under parallel requests.
   * null = unknown, used, expired or out of attempts.
   */
  async reserveAttempt(
    challengeId: string,
    now: Date = new Date(),
  ): Promise<ReservedAttempt | null> {
    if (!validToken(challengeId)) return null;
    const rows = await this.prisma.$queryRaw<
      { id: string; user_id: string; code_hash: string; code_salt: string; attempts: number }[]
    >`
      UPDATE login_challenges SET attempts = attempts + 1
      WHERE token_hash = ${hashToken(challengeId)}
        AND consumed_at IS NULL
        AND expires_at > ${now.toISOString()}::timestamptz
        AND attempts < ${MFA_MAX_ATTEMPTS}
      RETURNING id, user_id, code_hash, code_salt, attempts`;
    if (rows.length !== 1) return null;
    const r = rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      codeHash: r.code_hash,
      codeSalt: r.code_salt,
      attempts: Number(r.attempts),
    };
  }

  /**
   * Marks the challenge used. Conditional on the code that was compared (a resend in between
   * makes the old code worthless), so exactly one request can win.
   */
  async consume(id: string, codeHash: string, now: Date = new Date()): Promise<boolean> {
    const { count } = await this.prisma.loginChallenge.updateMany({
      where: { id, codeHash, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    return count === 1;
  }

  /** The challenge with its user, for a resend; null when unknown. */
  async findForResend(challengeId: string) {
    if (!validToken(challengeId)) return null;
    return this.prisma.loginChallenge.findUnique({
      where: { tokenHash: hashToken(challengeId) },
      select: {
        id: true,
        attempts: true,
        resendCount: true,
        lastSentAt: true,
        expiresAt: true,
        consumedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            facilityId: true,
            status: true,
            lockDate: true,
          },
        },
      },
    });
  }

  /**
   * Replaces the code (old one stops working), resets attempts and the expiry, counts a resend.
   * Conditional on the state that was read (`lastSentAt`), the cooldown and every limit:
   * null when another request changed the challenge first or a limit was reached.
   */
  async rotateCode(id: string, lastSentAt: Date, now: Date = new Date()): Promise<SentCode | null> {
    const code = generateMfaCode();
    const codeSalt = newCodeSalt();
    const expiresAt = codeExpiryOf(now);
    const { count } = await this.prisma.loginChallenge.updateMany({
      where: {
        id,
        lastSentAt,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: MFA_MAX_ATTEMPTS },
        resendCount: { lt: MFA_MAX_RESENDS },
        // Cooldown re-checked in the write itself.
        AND: [
          { lastSentAt: { lte: new Date(now.getTime() - MFA_RESEND_COOLDOWN_SECONDS * 1000) } },
        ],
      },
      data: {
        codeHash: hashMfaCode(code, codeSalt),
        codeSalt,
        attempts: 0,
        resendCount: { increment: 1 },
        lastSentAt: now,
        expiresAt,
      },
    });
    return count === 1 ? { code, expiresAt, resendAvailableAt: resendAvailableAtOf(now) } : null;
  }

  /** Drops a challenge whose email could not be sent (the user logs in again). */
  async remove(id: string): Promise<void> {
    await this.prisma.loginChallenge.deleteMany({ where: { id } });
  }
}
