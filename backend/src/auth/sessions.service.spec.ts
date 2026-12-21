import { loadConfig } from '../common/config/app-config';
import type { PrismaService } from '../common/prisma/prisma.service';
import { hashToken, LAST_SEEN_THROTTLE_MS, SessionsService } from './sessions.service';

interface Row {
  id: string;
  userId: string;
  tokenHash: string;
  device: string | null;
  ip: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

type Where = Partial<Record<keyof Row, unknown>> & {
  expiresAt?: { gt: Date };
  tokenHash?: string | { not: string };
};

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key as keyof Row];
    if (cond && typeof cond === 'object' && 'not' in cond) {
      return value !== (cond as { not: unknown }).not;
    }
    if (cond && typeof cond === 'object' && 'gt' in cond) {
      return value instanceof Date && value > (cond as { gt: Date }).gt;
    }
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
    return value === cond;
  });
}

/** In-memory stand-in for prisma.userSession (only what SessionsService uses). */
function fakePrisma() {
  const rows: Row[] = [];
  const userSession = {
    create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'revokedAt'> }) => {
      const row = { id: `s${rows.length + 1}`, revokedAt: null, ...data };
      rows.push(row);
      return row;
    }),
    findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
      return rows.find((r) => r.tokenHash === where.tokenHash) ?? null;
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Where; data: Partial<Row> }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    }),
    updateManyAndReturn: jest.fn(
      async ({ where, data }: { where: Where; data: Partial<Row>; select: { id: true } }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return hit.map((r) => ({ id: r.id }));
      },
    ),
  };
  return { rows, prisma: { userSession } as unknown as PrismaService, userSession };
}

const T0 = new Date('2026-12-17T00:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const DAY = 24 * 60 * 60 * 1000;

describe('SessionsService', () => {
  function setup(ttl = '30') {
    const fake = fakePrisma();
    const service = new SessionsService(fake.prisma, loadConfig({ SESSION_TTL_DAYS: ttl }));
    return { ...fake, service };
  }

  it('creates a 32-byte base64url token, stores only its SHA-256 and expires after the TTL', async () => {
    const { service, rows } = setup('30');
    const { token, expiresAt } = await service.create(
      'u1',
      { device: 'iPhone', ip: '1.2.3.4' },
      undefined,
      T0,
    );

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(expiresAt).toEqual(at(30 * DAY));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'u1', device: 'iPhone', ip: '1.2.3.4', expiresAt });
    expect(rows[0].tokenHash).toBe(hashToken(token));
    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('creates a different token every time', async () => {
    const { service } = setup();
    const a = await service.create('u1', { device: null, ip: null });
    const b = await service.create('u1', { device: null, ip: null });
    expect(a.token).not.toBe(b.token);
  });

  it('writes through the given transaction client', async () => {
    const { service, userSession } = setup();
    const tx = fakePrisma();
    await service.create('u1', { device: null, ip: null }, tx.prisma as never);
    expect(tx.userSession.create).toHaveBeenCalledTimes(1);
    expect(userSession.create).not.toHaveBeenCalled();
  });

  describe('findUserIdByToken', () => {
    it('returns the user of a live session', async () => {
      const { service } = setup();
      const { token } = await service.create('u1', { device: null, ip: null }, undefined, T0);
      await expect(service.findUserIdByToken(token, at(1000))).resolves.toBe('u1');
    });

    it.each([
      ['unknown token', 'nope'],
      ['empty token', ''],
      ['oversized token', 'x'.repeat(10_000)],
    ])('%s → null', async (_label, token) => {
      const { service } = setup();
      await service.create('u1', { device: null, ip: null }, undefined, T0);
      await expect(service.findUserIdByToken(token, T0)).resolves.toBeNull();
    });

    it('expired session → null (exactly at expiry and after)', async () => {
      const { service } = setup('1');
      const { token, expiresAt } = await service.create(
        'u1',
        { device: null, ip: null },
        undefined,
        T0,
      );
      await expect(
        service.findUserIdByToken(token, new Date(expiresAt.getTime() - 1)),
      ).resolves.toBe('u1');
      await expect(service.findUserIdByToken(token, expiresAt)).resolves.toBeNull();
    });

    it('revoked session → null', async () => {
      const { service } = setup();
      const { token } = await service.create('u1', { device: null, ip: null }, undefined, T0);
      await service.revoke(token, at(1));
      await expect(service.findUserIdByToken(token, at(2))).resolves.toBeNull();
    });

    it('refreshes lastSeenAt at most once per 5 minutes', async () => {
      const { service, rows } = setup();
      const { token } = await service.create('u1', { device: null, ip: null }, undefined, T0);

      await service.findUserIdByToken(token, at(LAST_SEEN_THROTTLE_MS - 1));
      expect(rows[0].lastSeenAt).toEqual(T0);

      await service.findUserIdByToken(token, at(LAST_SEEN_THROTTLE_MS));
      expect(rows[0].lastSeenAt).toEqual(at(LAST_SEEN_THROTTLE_MS));

      await service.findUserIdByToken(token, at(LAST_SEEN_THROTTLE_MS + 1000));
      expect(rows[0].lastSeenAt).toEqual(at(LAST_SEEN_THROTTLE_MS));
    });
  });

  describe('findLiveSession', () => {
    it('returns the session id and user of a live session', async () => {
      const { service, rows } = setup();
      const { token } = await service.create('u1', { device: null, ip: null }, undefined, T0);
      await expect(service.findLiveSession(token, at(1000))).resolves.toEqual({
        id: rows[0].id,
        userId: 'u1',
      });
    });

    it.each([
      ['unknown token', 'nope'],
      ['empty token', ''],
      ['oversized token', 'x'.repeat(10_000)],
    ])('%s → null', async (_label, token) => {
      const { service } = setup();
      await service.create('u1', { device: null, ip: null }, undefined, T0);
      await expect(service.findLiveSession(token, T0)).resolves.toBeNull();
    });

    it('revoked or expired session → null', async () => {
      const { service } = setup('1');
      const a = await service.create('u1', { device: null, ip: null }, undefined, T0);
      const b = await service.create('u1', { device: null, ip: null }, undefined, T0);
      await service.revoke(a.token, at(1));
      await expect(service.findLiveSession(a.token, at(2))).resolves.toBeNull();
      await expect(service.findLiveSession(b.token, b.expiresAt)).resolves.toBeNull();
    });
  });

  it('revoke returns the revoked session id once, then null', async () => {
    const { service, rows } = setup();
    const { token } = await service.create('u1', { device: null, ip: null });
    await expect(service.revoke(token)).resolves.toBe(rows[0].id);
    await expect(service.revoke(token)).resolves.toBeNull();
    await expect(service.revoke('unknown')).resolves.toBeNull();
    await expect(service.revoke('')).resolves.toBeNull();
  });

  it('revokeAllForUser revokes every live session of that user only and returns their ids', async () => {
    const { service, rows } = setup();
    const a = await service.create('u1', { device: 'a', ip: null }, undefined, T0);
    const b = await service.create('u1', { device: 'b', ip: null }, undefined, T0);
    const other = await service.create('u2', { device: null, ip: null }, undefined, T0);
    const already = await service.create('u1', { device: null, ip: null }, undefined, T0);
    await service.revoke(already.token, T0);

    await expect(service.revokeAllForUser('u1', undefined, at(1000))).resolves.toEqual([
      rows[0].id,
      rows[1].id,
    ]);
    await expect(service.findUserIdByToken(a.token, at(2000))).resolves.toBeNull();
    await expect(service.findUserIdByToken(b.token, at(2000))).resolves.toBeNull();
    await expect(service.findUserIdByToken(other.token, at(2000))).resolves.toBe('u2');
    await expect(service.revokeAllForUser('u1', undefined, at(3000))).resolves.toEqual([]);
  });

  it('revokeOthersForUser keeps the given session and revokes the other live ones', async () => {
    const { service, rows } = setup();
    const current = await service.create('u1', { device: 'a', ip: null }, undefined, T0);
    const phone = await service.create('u1', { device: 'b', ip: null }, undefined, T0);
    const other = await service.create('u2', { device: null, ip: null }, undefined, T0);

    await expect(
      service.revokeOthersForUser('u1', current.token, undefined, at(1000)),
    ).resolves.toEqual([rows[1].id]);
    await expect(service.findUserIdByToken(current.token, at(2000))).resolves.toBe('u1');
    await expect(service.findUserIdByToken(phone.token, at(2000))).resolves.toBeNull();
    await expect(service.findUserIdByToken(other.token, at(2000))).resolves.toBe('u2');
  });
});
