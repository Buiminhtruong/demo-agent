import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';

export interface HealthStatus {
  status: 'ok';
  db: 'up';
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthStatus> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', db: 'up' };
    } catch (err) {
      this.logger.warn(`Database check failed: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
