import { Controller, Get } from '@nestjs/common';
import { Public } from '../permissions/decorators';
import { HealthService, HealthStatus } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get()
  check(): Promise<HealthStatus> {
    return this.health.check();
  }
}
