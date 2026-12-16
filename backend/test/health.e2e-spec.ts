import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_CONFIG, AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';

async function createApp(prismaOverride?: PrismaClient): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (prismaOverride) builder = builder.overrideProvider(PrismaService).useValue(prismaOverride);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, app.get<AppConfig>(APP_CONFIG));
  await app.init();
  return app;
}

describe('GET /health (DB test thật)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('200 { status: ok, db: up }', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('đường dẫn không tồn tại → 404 { code: NOT_FOUND }', async () => {
    const res = await request(app.getHttpServer()).get('/khong-co');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(typeof res.body.message).toBe('string');
    expect(res.body).not.toHaveProperty('stack');
  });

  it('bật CORS cho http://localhost:8081', async () => {
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://localhost:8081');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:8081');
  });
});

describe('GET /health khi DB không kết nối được', () => {
  let app: INestApplication;
  let deadPrisma: PrismaClient;

  beforeAll(async () => {
    // Cổng 1 không có Postgres → kết nối bị từ chối ngay.
    deadPrisma = new PrismaClient({
      datasourceUrl: 'postgresql://shisetsu:shisetsu@127.0.0.1:1/shisetsu_test',
    });
    app = await createApp(deadPrisma);
  });
  afterAll(async () => {
    await app.close();
    await deadPrisma.$disconnect();
  });

  it('503 { code: SERVICE_UNAVAILABLE, message: Database unavailable }, app không sập', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' });
  });
});
