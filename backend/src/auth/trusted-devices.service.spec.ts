import type { PrismaService } from '../common/prisma/prisma.service';
import { hashToken } from './sessions.service';
import { TrustedDevicesService } from './trusted-devices.service';

interface Row {
  userId: string;
  tokenHash: string;
  device: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

const NOW = new Date('2026-12-17T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

/** In-memory trusted_devices with the where-clauses the service uses. */
function setup() {
  const rows: Row[] = [];
  const matches = (r: Row, where: Record<string, unknown>) =>
    (where.tokenHash === undefined || r.tokenHash === where.tokenHash) &&
    (where.userId === undefined || r.userId === where.userId) &&
    (where.revokedAt !== null || r.revokedAt === null) &&
    r.expiresAt > (where.expiresAt as { gt: Date }).gt;
  const trustedDevice = {
    create: jest.fn(
      async ({ data }: { data: Row }) => void rows.push({ ...data, revokedAt: null }),
    ),
    updateMany: jest.fn(
      async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    ),
  };
  const service = new TrustedDevicesService({ trustedDevice } as unknown as PrismaService);
  return { service, rows, trustedDevice };
}

describe('TrustedDevicesService', () => {
  it('create stores only the SHA-256 of a 43-char token; expires exactly 30 days later', async () => {
    const t = setup();
    const created = await t.service.create(
      'u1',
      { device: 'Pixel 9', ip: '203.0.113.9' },
      undefined,
      NOW,
    );
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.expiresAt.getTime() - NOW.getTime()).toBe(30 * DAY);
    expect(t.rows).toEqual([
      {
        userId: 'u1',
        tokenHash: hashToken(created.token),
        device: 'Pixel 9',
        ip: '203.0.113.9',
        createdAt: NOW,
        lastUsedAt: NOW,
        expiresAt: created.expiresAt,
        revokedAt: null,
      },
    ]);
    expect(JSON.stringify(t.rows)).not.toContain(created.token);
  });

  it('use: valid one millisecond before 30 days, refused at exactly 30 days; expiry never extended', async () => {
    const t = setup();
    const { token, expiresAt } = await t.service.create(
      'u1',
      { device: null, ip: null },
      undefined,
      NOW,
    );
    const justBefore = new Date(NOW.getTime() + 30 * DAY - 1);
    expect(await t.service.use('u1', token, justBefore)).toBe(true);
    expect(t.rows[0].lastUsedAt).toEqual(justBefore);
    expect(t.rows[0].expiresAt).toEqual(expiresAt);
    expect(await t.service.use('u1', token, new Date(NOW.getTime() + 30 * DAY))).toBe(false);
  });

  it("use: another user's token, an unknown token, an empty or oversized token → false", async () => {
    const t = setup();
    const { token } = await t.service.create('u1', { device: null, ip: null }, undefined, NOW);
    expect(await t.service.use('u2', token, NOW)).toBe(false);
    expect(await t.service.use('u1', 'not-a-token', NOW)).toBe(false);
    expect(await t.service.use('u1', '', NOW)).toBe(false);
    expect(await t.service.use('u1', 'x'.repeat(129), NOW)).toBe(false);
    expect(t.rows[0].lastUsedAt).toEqual(NOW);
  });

  it('revokeAllForUser revokes live devices of that user only; a revoked device is refused', async () => {
    const t = setup();
    const a = await t.service.create('u1', { device: null, ip: null }, undefined, NOW);
    await t.service.create('u1', { device: null, ip: null }, undefined, NOW);
    const other = await t.service.create('u2', { device: null, ip: null }, undefined, NOW);
    expect(await t.service.revokeAllForUser('u1', undefined, NOW)).toBe(2);
    expect(await t.service.use('u1', a.token, NOW)).toBe(false);
    expect(await t.service.use('u2', other.token, NOW)).toBe(true);
  });

  it('writes through the given transaction client', async () => {
    const t = setup();
    const tx = {
      trustedDevice: { create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    await t.service.create('u1', { device: null, ip: null }, tx as never, NOW);
    await t.service.revokeAllForUser('u1', tx as never, NOW);
    expect(tx.trustedDevice.create).toHaveBeenCalled();
    expect(tx.trustedDevice.updateMany).toHaveBeenCalled();
    expect(t.trustedDevice.create).not.toHaveBeenCalled();
  });
});
