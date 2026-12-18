import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../common/prisma/prisma.service';
import {
  AuditDetailsError,
  AuditService,
  FORBIDDEN_DETAIL_KEYS,
  MAX_AUDIT_DETAILS_BYTES,
} from './audit.service';

function setup() {
  const create = jest.fn().mockResolvedValue({});
  const prisma = { auditLog: { create } } as unknown as PrismaService;
  return { service: new AuditService(prisma), create };
}

describe('AuditService.record', () => {
  it('inserts one row with the given fields', async () => {
    const { service, create } = setup();
    await service.record({
      action: 'force_logout',
      actorUserId: 'actor-1',
      targetUserId: 'target-1',
      facilityId: 'fac-1',
      ip: '203.0.113.5',
      device: 'Pixel 8',
      details: { reason: 'lost phone' },
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        action: 'force_logout',
        actorUserId: 'actor-1',
        targetUserId: 'target-1',
        facilityId: 'fac-1',
        ip: '203.0.113.5',
        device: 'Pixel 8',
        details: { reason: 'lost phone' },
      },
    });
  });

  it('stores null for omitted optional fields and {} for details', async () => {
    const { service, create } = setup();
    await service.record({ action: 'login_failed' });
    expect(create).toHaveBeenCalledWith({
      data: {
        action: 'login_failed',
        actorUserId: null,
        targetUserId: null,
        facilityId: null,
        ip: null,
        device: null,
        details: {},
      },
    });
  });

  it('writes through the transaction client when one is passed', async () => {
    const { service, create } = setup();
    const txCreate = jest.fn().mockResolvedValue({});
    const tx = { auditLog: { create: txCreate } } as unknown as Prisma.TransactionClient;
    await service.record({ action: 'logout', actorUserId: 'u-1' }, tx);
    expect(txCreate).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('only inserts: the service exposes no update or delete method', () => {
    const { service } = setup();
    const names = Object.getOwnPropertyNames(Object.getPrototypeOf(service));
    expect(names.filter((n) => /update|delete|remove/i.test(n))).toEqual([]);
  });

  it('propagates database errors to the caller', async () => {
    const { service, create } = setup();
    create.mockRejectedValue(new Error('db down'));
    await expect(service.record({ action: 'logout' })).rejects.toThrow('db down');
  });
});

describe('AuditService.record details guard', () => {
  it.each(FORBIDDEN_DETAIL_KEYS.map((k) => [k]))(
    'rejects a top-level "%s" key and inserts nothing',
    async (key) => {
      const { service, create } = setup();
      await expect(
        service.record({ action: 'message_deleted', details: { [key]: 'x' } }),
      ).rejects.toThrow(AuditDetailsError);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([['Password'], ['TOKEN'], ['Otp'], ['MeSsAgE']])(
    'matches keys case-insensitively (%s)',
    async (key) => {
      const { service, create } = setup();
      await expect(
        service.record({ action: 'setting_changed', details: { [key]: 1 } }),
      ).rejects.toThrow(AuditDetailsError);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['newPassword'],
    ['current_password'],
    ['accessToken'],
    ['REFRESH_TOKEN'],
    ['clientSecret'],
    ['emailOtp'],
    ['messageBody'],
    ['postContent'],
  ])('rejects a key ending with a forbidden suffix (%s)', async (key) => {
    const { service, create } = setup();
    await expect(
      service.record({ action: 'setting_changed', details: { meta: { [key]: 'x' } } }),
    ).rejects.toThrow(AuditDetailsError);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows every key the current callers use', async () => {
    const { service, create } = setup();
    const details = {
      employeeCode: 'T-STAFF-01',
      reason: 'unknown_user',
      failedCount: 1,
      revokedSessions: 1,
      revokedDevices: 0,
      attempts: 2,
      resend: true,
      resendCount: 1,
      trustedDevice: true,
      mfa: true,
      expiresAt: '2026-12-31T00:00:00.000Z',
      sent: false,
      setting: 'staff_can_create_group',
      oldValue: false,
      newValue: true,
      messageId: 'm-1',
    };
    await service.record({ action: 'setting_changed', details });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ details }) });
  });

  it.each([['tokenCount'], ['passwordChangeRequired'], ['bodyLength'], ['contentType']])(
    'allows keys that only start with a forbidden word (%s)',
    async (key) => {
      const { service, create } = setup();
      await service.record({ action: 'setting_changed', details: { [key]: 1 } });
      expect(create).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects a forbidden key nested in an object', async () => {
    const { service } = setup();
    await expect(
      service.record({
        action: 'post_deleted',
        details: { post: { id: 'p-1', meta: { body: 'hello' } } },
      }),
    ).rejects.toThrow(/details\.post\.meta\.body/);
  });

  it('rejects a forbidden key inside an array of objects', async () => {
    const { service } = setup();
    await expect(
      service.record({
        action: 'csv_imported',
        details: { rows: [{ line: 1 }, { line: 2, password: 'secret!' }] },
      }),
    ).rejects.toThrow(/details\.rows\[1\]\.password/);
  });

  it('does not echo the forbidden value in the error message', async () => {
    const { service } = setup();
    const err: unknown = await service
      .record({ action: 'message_deleted', details: { text: 'private words' } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuditDetailsError);
    expect((err as Error).message).not.toContain('private words');
  });

  it('allows ordinary keys, including ones that only contain a forbidden word', async () => {
    const { service, create } = setup();
    const details = {
      employeeCode: 'T-STAFF-01',
      reason: 'invalid_password',
      revokedSessions: 2,
      messageId: 'm-1',
      setting: 'staff_can_create_group',
      oldValue: false,
      newValue: true,
      items: [{ id: 'a' }, 'plain string', 3, null],
    };
    await service.record({ action: 'setting_changed', details });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ details }) });
  });

  it('allows forbidden words as values (only keys are checked)', async () => {
    const { service, create } = setup();
    await service.record({ action: 'login_failed', details: { reason: 'token' } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it(`rejects details larger than ${MAX_AUDIT_DETAILS_BYTES} bytes of JSON`, async () => {
    const { service, create } = setup();
    await expect(
      service.record({
        action: 'csv_imported',
        details: { note: 'x'.repeat(MAX_AUDIT_DETAILS_BYTES) },
      }),
    ).rejects.toThrow(/too large/);
    expect(create).not.toHaveBeenCalled();
  });

  it('counts bytes, not characters (multi-byte text)', async () => {
    const { service, create } = setup();
    // 2,000 Japanese characters are 6,000 bytes in UTF-8.
    await expect(
      service.record({ action: 'csv_imported', details: { note: 'あ'.repeat(2000) } }),
    ).rejects.toThrow(AuditDetailsError);
    expect(create).not.toHaveBeenCalled();
  });

  it('accepts details right at the size limit', async () => {
    const { service, create } = setup();
    const overhead = JSON.stringify({ note: '' }).length;
    const details = { note: 'x'.repeat(MAX_AUDIT_DETAILS_BYTES - overhead) };
    await service.record({ action: 'csv_imported', details });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('rejects inside a transaction too, before touching the transaction client', async () => {
    const { service } = setup();
    const txCreate = jest.fn();
    const tx = { auditLog: { create: txCreate } } as unknown as Prisma.TransactionClient;
    await expect(
      service.record({ action: 'setting_changed', details: { secret: 'x' } }, tx),
    ).rejects.toThrow(AuditDetailsError);
    expect(txCreate).not.toHaveBeenCalled();
  });
});
