import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';
import { SettingsService } from './settings.service';

const hq: AuthUser = { id: 'u-hq', role: 'hq_admin', facilityId: 'hq-fac', regionId: null };
const ctx = { ip: '203.0.113.20', device: 'Chrome on Windows' };

function setup(row: unknown, rows: unknown[] = []) {
  const findUnique = jest.fn().mockResolvedValue(row);
  const findMany = jest.fn().mockResolvedValue(rows);
  const upsert = jest.fn().mockResolvedValue({});
  const tx = { appSetting: { findUnique, upsert } };
  const $transaction = jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
  const prisma = {
    appSetting: { findUnique, findMany, upsert },
    $transaction,
  } as unknown as PrismaService;
  const record = jest.fn().mockResolvedValue(undefined);
  const audit = { record } as unknown as AuditService;
  return {
    service: new SettingsService(prisma, audit),
    findUnique,
    findMany,
    upsert,
    record,
    tx,
    $transaction,
  };
}

describe('SettingsService.getStaffCanCreateGroup', () => {
  it('no row → false (default OFF)', async () => {
    const { service, findUnique } = setup(null);
    expect(await service.getStaffCanCreateGroup()).toBe(false);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'staff_can_create_group' } });
  });

  it.each([true, false])('row { enabled: %s } → %s', async (enabled) => {
    const { service } = setup({ key: 'staff_can_create_group', value: { enabled } });
    expect(await service.getStaffCanCreateGroup()).toBe(enabled);
  });

  it.each([
    ['string "true"', { enabled: 'true' }],
    ['number 1', { enabled: 1 }],
    ['bare true', true],
  ])('invalid stored value (%s) → false (safe: treated as OFF)', async (_label, value) => {
    const { service } = setup({ key: 'staff_can_create_group', value });
    expect(await service.getStaffCanCreateGroup()).toBe(false);
  });

  it('reads the database on every call (no cache)', async () => {
    const { service, findUnique } = setup(null);
    await service.getStaffCanCreateGroup();
    await service.getStaffCanCreateGroup();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsService.getLoginMaxAttempts', () => {
  it('no row → default 5', async () => {
    const { service, findUnique } = setup(null);
    expect(await service.getLoginMaxAttempts()).toBe(5);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'login_max_attempts' } });
  });

  it.each([3, 7, 10])('row { value: %s } → %s', async (value) => {
    const { service } = setup({ key: 'login_max_attempts', value: { value } });
    expect(await service.getLoginMaxAttempts()).toBe(value);
  });

  it.each([
    ['below min', { value: 2 }],
    ['above max', { value: 11 }],
    ['string', { value: '4' }],
    ['fraction', { value: 4.5 }],
    ['bare number', 4],
    ['null', null],
  ])('invalid stored value (%s) → default 5', async (_label, value) => {
    const { service } = setup({ key: 'login_max_attempts', value });
    expect(await service.getLoginMaxAttempts()).toBe(5);
  });

  it('reads the database on every call (no cache)', async () => {
    const { service, findUnique } = setup(null);
    await service.getLoginMaxAttempts();
    await service.getLoginMaxAttempts();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsService.getTwoFactorPolicy', () => {
  const admin = (value: unknown) => ({ key: 'two_factor_admin_required', value });
  const staff = (value: unknown) => ({ key: 'two_factor_staff_required', value });

  it('no rows → admins required, staff not (defaults); both keys read in one query', async () => {
    const { service, findMany } = setup(null, []);
    expect(await service.getTwoFactorPolicy()).toEqual({
      adminRequired: true,
      staffRequired: false,
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { key: { in: ['two_factor_admin_required', 'two_factor_staff_required'] } },
    });
  });

  it('reads both switches from their rows', async () => {
    const { service } = setup(null, [admin({ enabled: false }), staff({ enabled: true })]);
    expect(await service.getTwoFactorPolicy()).toEqual({
      adminRequired: false,
      staffRequired: true,
    });
  });

  it.each([
    ['string', { enabled: 'false' }],
    ['bare boolean', false],
    ['extra field', { enabled: false, x: 1 }],
  ])('invalid stored value (%s) → the default of that switch', async (_label, value) => {
    const { service } = setup(null, [admin(value), staff(value)]);
    expect(await service.getTwoFactorPolicy()).toEqual({
      adminRequired: true,
      staffRequired: false,
    });
  });

  it('reads the database on every call (no cache)', async () => {
    const { service, findMany } = setup(null, []);
    await service.getTwoFactorPolicy();
    await service.getTwoFactorPolicy();
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsService.setStaffCanCreateGroup', () => {
  it('upserts { enabled } with who changed it and returns the new value', async () => {
    const { service, upsert } = setup(null);
    expect(await service.setStaffCanCreateGroup(true, hq, ctx)).toBe(true);
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'staff_can_create_group' },
      create: { key: 'staff_can_create_group', value: { enabled: true }, updatedById: 'u-hq' },
      update: { value: { enabled: true }, updatedById: 'u-hq' },
    });
  });

  it('records setting_changed with the old and new value, in the same transaction', async () => {
    const { service, record, tx, $transaction } = setup({
      key: 'staff_can_create_group',
      value: { enabled: true },
    });
    await service.setStaffCanCreateGroup(false, hq, ctx);
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(
      {
        action: 'setting_changed',
        actorUserId: 'u-hq',
        facilityId: 'hq-fac',
        ip: '203.0.113.20',
        device: 'Chrome on Windows',
        details: { setting: 'staff_can_create_group', oldValue: true, newValue: false },
      },
      tx,
    );
  });

  it('old value is false (the default) when there was no row yet', async () => {
    const { service, record } = setup(null);
    await service.setStaffCanCreateGroup(true, hq, ctx);
    expect(record.mock.calls[0][0].details).toEqual({
      setting: 'staff_can_create_group',
      oldValue: false,
      newValue: true,
    });
  });

  it('reads the old value before writing the new one', async () => {
    const { service, findUnique, upsert } = setup(null);
    await service.setStaffCanCreateGroup(true, hq, ctx);
    expect(findUnique.mock.invocationCallOrder[0]).toBeLessThan(upsert.mock.invocationCallOrder[0]);
  });

  it('fails as a whole when the audit row cannot be written', async () => {
    const { service, record } = setup(null);
    record.mockRejectedValue(new Error('audit down'));
    await expect(service.setStaffCanCreateGroup(true, hq, ctx)).rejects.toThrow('audit down');
  });
});
