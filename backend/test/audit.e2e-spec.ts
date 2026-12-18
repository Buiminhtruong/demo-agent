import { PrismaClient } from '@prisma/client';
import { AUDIT_RETENTION_YEARS } from '@shisetsu/shared';
import { deleteAuditLogsForTest } from './audit-maintenance';

const DAY_MS = 24 * 60 * 60 * 1000;

/** `years` calendar years before now, shifted by `extraDays` (positive = further in the past). */
function yearsAgo(years: number, extraDays = 0): Date {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  return new Date(d.getTime() - extraDays * DAY_MS);
}

describe('audit_logs and user lock columns (real database)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let facilityId: string;

  beforeAll(async () => {
    await deleteAuditLogsForTest(prisma);
    await prisma.userSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.facility.deleteMany();
    await prisma.region.deleteMany();
    const region = await prisma.region.create({ data: { code: 'R-AUD', name: 'Audit region' } });
    const facility = await prisma.facility.create({
      data: { code: 'CB-AUD', name: 'Audit care', type: 'care', regionId: region.id },
    });
    facilityId = facility.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('INSERT works and defaults are applied', async () => {
    const row = await prisma.auditLog.create({ data: { action: 'login_failed' } });
    expect(row).toMatchObject({
      action: 'login_failed',
      actorUserId: null,
      targetUserId: null,
      facilityId: null,
      ip: null,
      device: null,
      details: {},
    });
    expect(row.occurredAt).toBeInstanceOf(Date);
  });

  it('UPDATE on audit_logs is rejected by the trigger and the row is unchanged', async () => {
    const row = await prisma.auditLog.create({ data: { action: 'logout', ip: '203.0.113.1' } });
    await expect(
      prisma.auditLog.update({ where: { id: row.id }, data: { action: 'login_succeeded' } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET details = '{"x":1}'::jsonb WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    const after = await prisma.auditLog.findUnique({ where: { id: row.id } });
    expect(after).toMatchObject({ action: 'logout', ip: '203.0.113.1', details: {} });
  });

  // The trigger lets an UPDATE through only when it changes nothing but actor_user_id /
  // target_user_id to NULL AND the referenced user no longer exists (the FK ON DELETE SET NULL).
  it('changing actor_user_id to a different user is rejected by the trigger', async () => {
    const a = await prisma.user.create({
      data: { employeeCode: 'AUD-ACT-A', name: 'a', role: 'staff', facilityId },
    });
    const b = await prisma.user.create({
      data: { employeeCode: 'AUD-ACT-B', name: 'b', role: 'staff', facilityId },
    });
    const row = await prisma.auditLog.create({ data: { action: 'logout', actorUserId: a.id } });
    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET actor_user_id = ${b.id}::uuid WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.actorUserId).toBe(a.id);
  });

  it('a manual UPDATE setting actor_user_id or target_user_id to NULL is rejected while the user exists', async () => {
    const a = await prisma.user.create({
      data: { employeeCode: 'AUD-NUL-A', name: 'a', role: 'staff', facilityId },
    });
    const row = await prisma.auditLog.create({
      data: { action: 'logout', actorUserId: a.id, targetUserId: a.id },
    });
    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET actor_user_id = NULL WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET target_user_id = NULL WHERE id = ${row.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.auditLog.update({
        where: { id: row.id },
        data: { actorUserId: null, targetUserId: null },
      }),
    ).rejects.toThrow(/append-only/);
    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after).toMatchObject({ actorUserId: a.id, targetUserId: a.id });
  });

  it('deleting the actor keeps the row and leaves a different, existing target untouched', async () => {
    const actor = await prisma.user.create({
      data: { employeeCode: 'AUD-DEL-ACT', name: 'a', role: 'staff', facilityId },
    });
    const target = await prisma.user.create({
      data: { employeeCode: 'AUD-DEL-TGT', name: 't', role: 'staff', facilityId },
    });
    const row = await prisma.auditLog.create({
      data: { action: 'role_changed', actorUserId: actor.id, targetUserId: target.id },
    });
    await prisma.user.delete({ where: { id: actor.id } });
    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after).toMatchObject({ actorUserId: null, targetUserId: target.id });
  });

  it('deleting several referenced users in one statement keeps their audit rows', async () => {
    const a = await prisma.user.create({
      data: { employeeCode: 'AUD-BULK-A', name: 'a', role: 'staff', facilityId },
    });
    const b = await prisma.user.create({
      data: { employeeCode: 'AUD-BULK-B', name: 'b', role: 'staff', facilityId },
    });
    const row = await prisma.auditLog.create({
      data: { action: 'force_logout', actorUserId: a.id, targetUserId: b.id },
    });
    await prisma.user.deleteMany({ where: { id: { in: [a.id, b.id] } } });
    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after).toMatchObject({ actorUserId: null, targetUserId: null });
  });

  it('deleting a user keeps their audit rows (actor/target become null)', async () => {
    const user = await prisma.user.create({
      data: { employeeCode: 'AUD-DEL', name: 'x', role: 'staff', facilityId },
    });
    const row = await prisma.auditLog.create({
      data: { action: 'force_logout', actorUserId: user.id, targetUserId: user.id },
    });
    await prisma.user.delete({ where: { id: user.id } });
    const after = await prisma.auditLog.findUnique({ where: { id: row.id } });
    expect(after).toMatchObject({ action: 'force_logout', actorUserId: null, targetUserId: null });
  });

  describe('DELETE and TRUNCATE guard (retention)', () => {
    const exists = async (id: string) =>
      (await prisma.auditLog.findUnique({ where: { id } })) !== null;

    it('DELETE of a new row is rejected and the row stays', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout' } });
      await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(
        /younger than 5 years/,
      );
      await expect(
        prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${row.id}::uuid`,
      ).rejects.toThrow(/younger than 5 years/);
      expect(await exists(row.id)).toBe(true);
    });

    it('DELETE of a row just under the retention period is rejected', async () => {
      const row = await prisma.auditLog.create({
        data: { action: 'logout', occurredAt: yearsAgo(AUDIT_RETENTION_YEARS, -1) },
      });
      await expect(
        prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${row.id}::uuid`,
      ).rejects.toThrow(/younger than 5 years/);
      expect(await exists(row.id)).toBe(true);
    });

    it('DELETE of a row older than the retention period succeeds (retention job)', async () => {
      const row = await prisma.auditLog.create({
        data: { action: 'logout', occurredAt: yearsAgo(AUDIT_RETENTION_YEARS, 1) },
      });
      const count = await prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${row.id}::uuid`;
      expect(count).toBe(1);
      expect(await exists(row.id)).toBe(false);
    });

    it('a bulk DELETE that touches one young row fails as a whole (old rows stay too)', async () => {
      const old = await prisma.auditLog.create({
        data: { action: 'csv_imported', occurredAt: yearsAgo(AUDIT_RETENTION_YEARS, 30) },
      });
      const young = await prisma.auditLog.create({ data: { action: 'csv_imported' } });
      await expect(
        prisma.auditLog.deleteMany({ where: { action: 'csv_imported' } }),
      ).rejects.toThrow(/younger than 5 years/);
      expect(await exists(old.id)).toBe(true);
      expect(await exists(young.id)).toBe(true);
    });

    it('TRUNCATE is rejected and rows stay', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout' } });
      await expect(prisma.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(
        /TRUNCATE is not allowed/,
      );
      expect(await exists(row.id)).toBe(true);
    });

    it('SET LOCAL outside a transaction does not open the bypass', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout' } });
      await prisma.$executeRawUnsafe(`SET LOCAL app.audit_maintenance = 'on'`);
      await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(
        /younger than 5 years/,
      );
      expect(await exists(row.id)).toBe(true);
    });

    it('any value other than "on" does not open the bypass', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout' } });
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.audit_maintenance = 'true'`);
          await tx.auditLog.delete({ where: { id: row.id } });
        }),
      ).rejects.toThrow(/younger than 5 years/);
      expect(await exists(row.id)).toBe(true);
    });

    it('the test-only maintenance bypass deletes young rows inside its transaction', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout', ip: '203.0.113.77' } });
      expect(await deleteAuditLogsForTest(prisma, { id: row.id })).toBe(1);
      expect(await exists(row.id)).toBe(false);
      // The setting ends with the transaction: a later plain DELETE is rejected again.
      const next = await prisma.auditLog.create({ data: { action: 'logout' } });
      await expect(prisma.auditLog.delete({ where: { id: next.id } })).rejects.toThrow(
        /younger than 5 years/,
      );
    });

    it('the maintenance bypass does not allow UPDATE', async () => {
      const row = await prisma.auditLog.create({ data: { action: 'logout' } });
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.audit_maintenance = 'on'`);
          await tx.auditLog.update({ where: { id: row.id }, data: { action: 'login_succeeded' } });
        }),
      ).rejects.toThrow(/append-only/);
    });
  });

  it('new user columns default correctly', async () => {
    const user = await prisma.user.create({
      data: { employeeCode: 'AUD-DEF', name: 'x', role: 'staff', facilityId },
    });
    expect(user).toMatchObject({
      failedLoginCount: 0,
      lockedAt: null,
      lockReason: null,
      lastLoginAt: null,
    });
  });
});
