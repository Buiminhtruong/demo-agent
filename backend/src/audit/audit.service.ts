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
  /** Never put passwords or tokens here. */
  details?: Record<string, unknown>;
}

/** Append-only audit trail: INSERT only (the database also rejects UPDATE with a trigger). */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass `tx` to write in the caller's transaction. */
  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditLog.create({
      data: {
        action: entry.action,
        actorUserId: entry.actorUserId ?? null,
        targetUserId: entry.targetUserId ?? null,
        facilityId: entry.facilityId ?? null,
        ip: entry.ip ?? null,
        device: entry.device ?? null,
        details: (entry.details ?? {}) as Prisma.InputJsonObject,
      },
    });
  }
}
