import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PERMISSION_MATRIX, ROLES } from '@shisetsu/shared';
import type { Request } from 'express';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_CONFIG, AppConfig } from '../src/common/config/app-config';
import {
  AuthUser,
  CURRENT_USER_RESOLVER,
  CurrentUserResolver,
} from '../src/permissions/current-user';
import { PermissionsService } from '../src/permissions/permissions.service';
import { deleteAuditLogsForTest } from './audit-maintenance';

/**
 * Fake identity that exists ONLY in this test file: a header carries the employee code, and the
 * real user is looked up in the test DB through PermissionsService.loadAuthUser (the same function
 * the login resolver of #22228 uses).
 */
const TEST_HEADER = 'x-e2e-employee-code';

class E2eCurrentUserResolver implements CurrentUserResolver {
  service?: PermissionsService;

  constructor(private readonly prisma: PrismaClient) {}

  async resolve(req: Request): Promise<AuthUser | null> {
    const code = req.headers[TEST_HEADER];
    if (typeof code !== 'string' || !this.service) return null;
    const user = await this.prisma.user.findUnique({
      where: { employeeCode: code },
      select: { id: true },
    });
    return user ? this.service.loadAuthUser(user.id) : null;
  }
}

async function createApp(resolver?: CurrentUserResolver): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (resolver) builder = builder.overrideProvider(CURRENT_USER_RESOLVER).useValue(resolver);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, app.get<AppConfig>(APP_CONFIG));
  await app.init();
  return app;
}

const PUT_SWITCH = '/admin/settings/staff-group-creation';

describe('Permissions over HTTP (real test DB)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const resolver = new E2eCurrentUserResolver(prisma);
  let app: INestApplication;

  const as = (code: string | null) => {
    const agent = request(app.getHttpServer());
    const wrap = (r: request.Test) => (code ? r.set(TEST_HEADER, code) : r);
    return {
      get: (url: string) => wrap(agent.get(url)),
      put: (url: string, body: unknown) => wrap(agent.put(url).send(body as object)),
      patch: (url: string, body: unknown) => wrap(agent.patch(url).send(body as object)),
      delete: (url: string) => wrap(agent.delete(url)),
    };
  };

  /** Switch value read straight from the DB (no row = off). */
  async function switchRow(): Promise<unknown> {
    const row = await prisma.appSetting.findUnique({ where: { key: 'staff_can_create_group' } });
    return row?.value ?? null;
  }

  const settingAudits = () =>
    prisma.auditLog.findMany({
      where: { action: 'setting_changed' },
      orderBy: { occurredAt: 'asc' },
    });

  beforeAll(async () => {
    // Self-contained: other e2e files may have deleted data; seed is idempotent.
    await seed(prisma);
    app = await createApp(resolver);
    resolver.service = app.get(PermissionsService);
  }, 60_000);

  beforeEach(async () => {
    await prisma.appSetting.deleteMany();
    await deleteAuditLogsForTest(prisma, { action: 'setting_changed' });
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany();
    await deleteAuditLogsForTest(prisma, { action: 'setting_changed' });
    await app.close();
    await prisma.$disconnect();
  });

  describe('not authenticated', () => {
    it.each(['/admin/permissions', '/me/permissions'])('GET %s → 401 UNAUTHORIZED', async (url) => {
      const res = await as(null).get(url);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
      expect(typeof res.body.message).toBe('string');
    });

    it('PUT switch → 401, switch unchanged, nothing audit-logged', async () => {
      const res = await as(null).put(PUT_SWITCH, { enabled: true });
      expect(res.status).toBe(401);
      expect(await switchRow()).toBeNull();
      expect(await settingAudits()).toEqual([]);
    });

    it('/health still 200 without an identity', async () => {
      const res = await as(null).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', db: 'up' });
    });

    it('locked user → 401', async () => {
      await prisma.user.update({ where: { employeeCode: 'T-FAC-01' }, data: { status: 'locked' } });
      try {
        const res = await as('T-FAC-01').get('/me/permissions');
        expect(res.status).toBe(401);
      } finally {
        await prisma.user.update({
          where: { employeeCode: 'T-FAC-01' },
          data: { status: 'active' },
        });
      }
    });
  });

  describe('staff calling admin endpoints directly', () => {
    it('GET /admin/permissions → 403 FORBIDDEN', async () => {
      const res = await as('T-STAFF-01').get('/admin/permissions');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('PUT switch on → 403, switch unchanged', async () => {
      const res = await as('T-STAFF-01').put(PUT_SWITCH, { enabled: true });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await switchRow()).toBeNull();
    });
  });

  describe.each(['T-AREA-01', 'T-FAC-01'])('%s', (code) => {
    it('GET /admin/permissions → 200', async () => {
      const res = await as(code).get('/admin/permissions');
      expect(res.status).toBe(200);
      expect(res.body.matrix).toEqual(PERMISSION_MATRIX);
    });

    it('PUT switch → 403, switch unchanged, nothing audit-logged', async () => {
      const res = await as(code).put(PUT_SWITCH, { enabled: true });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await switchRow()).toBeNull();
      expect(await settingAudits()).toEqual([]);
    });
  });

  it('GET /admin/permissions (hq) returns the matrix from shared (no display labels), roles, switch state', async () => {
    const res = await as('T-HQ-01').get('/admin/permissions');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      matrix: PERMISSION_MATRIX,
      roles: [...ROLES],
      settings: { staffCanCreateGroup: false },
    });
  });

  it('GET /me/permissions returns the actual role and scope', async () => {
    const res = await as('T-AREA-01').get('/me/permissions');
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('area_admin');
    expect(res.body.permissions['account.manage']).toBe('region');
    expect(res.body.permissions['system.manage']).toBe('none');
  });

  it('hq turns the switch on → staff can create groups at once; off → lost at once, facility manager keeps it', async () => {
    const before = await as('T-STAFF-01').get('/me/permissions');
    expect(before.body.permissions['group.create_facility']).toBe('none');

    const on = await as('T-HQ-01').put(PUT_SWITCH, { enabled: true });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ staffCanCreateGroup: true });
    const afterOn = await as('T-STAFF-01').get('/me/permissions');
    expect(afterOn.body.permissions['group.create_facility']).toBe('facility');
    const admin = await as('T-HQ-01').get('/admin/permissions');
    expect(admin.body.settings).toEqual({ staffCanCreateGroup: true });

    const off = await as('T-HQ-01').put(PUT_SWITCH, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ staffCanCreateGroup: false });
    const afterOff = await as('T-STAFF-01').get('/me/permissions');
    expect(afterOff.body.permissions['group.create_facility']).toBe('none');
    const manager = await as('T-FAC-01').get('/me/permissions');
    expect(manager.body.permissions['group.create_facility']).toBe('facility');

    const hq = await prisma.user.findUnique({ where: { employeeCode: 'T-HQ-01' } });
    const row = await prisma.appSetting.findUnique({ where: { key: 'staff_can_create_group' } });
    expect(row?.updatedById).toBe(hq?.id);
  });

  it('each switch change writes a setting_changed audit row with who, old/new value, IP and device', async () => {
    const hq = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'T-HQ-01' } });
    await as('T-HQ-01')
      .put(PUT_SWITCH, { enabled: true })
      .set('User-Agent', 'E2E-Browser/1.0')
      .expect(200);
    await as('T-HQ-01').put(PUT_SWITCH, { enabled: false }).expect(200);

    const rows = await settingAudits();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      action: 'setting_changed',
      actorUserId: hq.id,
      targetUserId: null,
      facilityId: hq.facilityId,
      device: 'E2E-Browser/1.0',
      details: { setting: 'staff_can_create_group', oldValue: false, newValue: true },
    });
    expect(rows[0].ip).toEqual(expect.any(String));
    expect(rows[1].details).toEqual({
      setting: 'staff_can_create_group',
      oldValue: true,
      newValue: false,
    });
  });

  it.each([
    ['enabled is the word "yes"', { enabled: 'yes' }],
    ['enabled is the string "true"', { enabled: 'true' }],
    ['enabled is the number 1', { enabled: 1 }],
    ['empty body', {}],
    ['extra field', { enabled: true, x: 1 }],
  ])(
    'hq sends an invalid body (%s) → 400 VALIDATION, old value kept, nothing extra logged',
    async (_label, body) => {
      await as('T-HQ-01').put(PUT_SWITCH, { enabled: true }).expect(200);
      const res = await as('T-HQ-01').put(PUT_SWITCH, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION');
      expect(await switchRow()).toEqual({ enabled: true });
      expect(await settingAudits()).toHaveLength(1);
    },
  );

  describe('no API can change or delete audit logs (hq_admin included)', () => {
    const someId = '00000000-0000-4000-8000-000000000001';
    const urls = [
      '/audit-logs',
      `/audit-logs/${someId}`,
      '/admin/audit-logs',
      `/admin/audit-logs/${someId}`,
    ];

    it.each(urls)('PUT / PATCH / DELETE %s → 404 and audit rows stay', async (url) => {
      await as('T-HQ-01').put(PUT_SWITCH, { enabled: true }).expect(200);
      const before = await settingAudits();
      expect((await as('T-HQ-01').put(url, { action: 'logout' })).status).toBe(404);
      expect((await as('T-HQ-01').patch(url, { action: 'logout' })).status).toBe(404);
      expect((await as('T-HQ-01').delete(url)).status).toBe(404);
      expect(await settingAudits()).toEqual(before);
    });
  });
});

describe('Real app (default resolver)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('does not take the identity from headers: the test header still gets 401', async () => {
    const res = await request(app.getHttpServer())
      .get('/me/permissions')
      .set(TEST_HEADER, 'T-HQ-01')
      .set('x-user-id', 'T-HQ-01');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('/health still 200', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
  });
});
