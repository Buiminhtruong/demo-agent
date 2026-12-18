import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditAction } from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';

export interface AuditEntry {
  action: AuditAction;
  actorUserId?: string | null;
  targetUserId?: string | null;
  facilityId?: string | null;
  ip?: string | null;
  device?: string | null;
  /**
   * Small facts about the action (ids, reasons, counts, old/new values). Message content,
   * passwords, codes and tokens are rejected: see FORBIDDEN_DETAIL_KEYS.
   */
  details?: Record<string, unknown>;
}

/**
 * Keys that must never appear in `details`, at any depth, compared case-insensitively on the
 * whole key: `code` or `message` are rejected. See also FORBIDDEN_DETAIL_KEY_SUFFIXES.
 */
export const FORBIDDEN_DETAIL_KEYS = [
  'content',
  'body',
  'message',
  'text',
  'password',
  'token',
  'secret',
  'code',
  'otp',
] as const;

/**
 * Keys ending with one of these (case-insensitive) are rejected too, e.g. `newPassword`,
 * `accessToken`, `messageBody`. `code`, `text` and `message` are not suffixes on purpose:
 * `employeeCode` and `messageId` are harmless.
 */
export const FORBIDDEN_DETAIL_KEY_SUFFIXES = [
  'password',
  'token',
  'secret',
  'otp',
  'body',
  'content',
] as const;

/** Upper bound of `details` as UTF-8 JSON. */
export const MAX_AUDIT_DETAILS_BYTES = 4096;

const FORBIDDEN = new Set<string>(FORBIDDEN_DETAIL_KEYS);

function isForbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  return FORBIDDEN.has(lower) || FORBIDDEN_DETAIL_KEY_SUFFIXES.some((s) => lower.endsWith(s));
}

/** A caller passed details the audit log must not store: a programming error, never swallowed. */
export class AuditDetailsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditDetailsError';
  }
}

/** Throws AuditDetailsError when details are too large or hold a forbidden key. */
export function assertSafeDetails(details: Record<string, unknown>): void {
  const bytes = Buffer.byteLength(JSON.stringify(details), 'utf8');
  if (bytes > MAX_AUDIT_DETAILS_BYTES) {
    throw new AuditDetailsError(
      `Audit details too large: ${bytes} bytes (max ${MAX_AUDIT_DETAILS_BYTES})`,
    );
  }
  findForbiddenKey(details, 'details');
}

/** The error names the path of the key only, never the value. */
function findForbiddenKey(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => findForbiddenKey(item, `${path}[${i}]`));
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    if (isForbiddenKey(key)) {
      throw new AuditDetailsError(`Audit details must not contain the key ${childPath}`);
    }
    findForbiddenKey(child, childPath);
  }
}

/**
 * Append-only audit trail: INSERT only. The database rejects UPDATE, DELETE of rows younger than
 * the retention period, and TRUNCATE.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass `tx` to write in the caller's transaction. Throws AuditDetailsError on unsafe details. */
  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const details = entry.details ?? {};
    assertSafeDetails(details);
    const client = tx ?? this.prisma;
    await client.auditLog.create({
      data: {
        action: entry.action,
        actorUserId: entry.actorUserId ?? null,
        targetUserId: entry.targetUserId ?? null,
        facilityId: entry.facilityId ?? null,
        ip: entry.ip ?? null,
        device: entry.device ?? null,
        details: details as Prisma.InputJsonObject,
      },
    });
  }
}
