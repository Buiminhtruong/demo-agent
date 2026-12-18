import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * TEST-ONLY cleanup of audit_logs. The database rejects deleting rows younger than 5 years
 * unless `app.audit_maintenance` is 'on' for the current transaction (see the migration
 * `audit_logs_retention_guard`). The application must never use this bypass.
 */
export async function deleteAuditLogsForTest(
  prisma: PrismaClient,
  where?: Prisma.AuditLogWhereInput,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL app.audit_maintenance = 'on'`);
    const { count } = await tx.auditLog.deleteMany(where ? { where } : undefined);
    return count;
  });
}
