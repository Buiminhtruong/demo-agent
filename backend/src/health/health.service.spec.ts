import { ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service';
import { PrismaService } from '../common/prisma/prisma.service';

function makeService(queryRaw: jest.Mock): HealthService {
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  return new HealthService(prisma);
}

describe('HealthService', () => {
  it('trả { status: ok, db: up } khi truy vấn DB thành công', async () => {
    const service = makeService(jest.fn().mockResolvedValue([{ '?column?': 1 }]));
    await expect(service.check()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('ném ServiceUnavailableException "Database unavailable" khi DB lỗi', async () => {
    const service = makeService(jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));
    const err = await service.check().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as ServiceUnavailableException).message).toBe('Database unavailable');
  });
});
