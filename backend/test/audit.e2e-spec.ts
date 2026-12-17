import { PrismaClient } from '@prisma/client';

describe('audit_logs and user lock columns (real database)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let facilityId: string;

  beforeAll(async () => {
    await prisma.auditLog.deleteMany();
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
