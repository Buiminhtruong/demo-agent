import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from './audit.service';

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
