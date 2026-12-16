import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PERMISSION_LABELS_JA, PERMISSION_MATRIX, ROLES } from '@shisetsu/shared';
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

/**
 * Danh tính giả CHỈ có trong file test: header mang mã nhân viên, tra người dùng thật trong DB test
 * qua PermissionsService.loadAuthUser (cùng hàm resolver đăng nhập #22228 sẽ dùng).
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

describe('Phân quyền qua HTTP (DB test thật)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const resolver = new E2eCurrentUserResolver(prisma);
  let app: INestApplication;

  const as = (code: string | null) => {
    const agent = request(app.getHttpServer());
    const wrap = (r: request.Test) => (code ? r.set(TEST_HEADER, code) : r);
    return {
      get: (url: string) => wrap(agent.get(url)),
      put: (url: string, body: unknown) => wrap(agent.put(url).send(body as object)),
    };
  };

  /** Giá trị công tắc đọc thẳng từ DB (không có dòng = tắt). */
  async function switchRow(): Promise<unknown> {
    const row = await prisma.appSetting.findUnique({ where: { key: 'staff_can_create_group' } });
    return row?.value ?? null;
  }

  beforeAll(async () => {
    // Tự đủ: các e2e khác có thể đã xoá dữ liệu; seed chạy lại không trùng.
    await seed(prisma);
    app = await createApp(resolver);
    resolver.service = app.get(PermissionsService);
  }, 60_000);

  beforeEach(async () => {
    await prisma.appSetting.deleteMany();
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany();
    await app.close();
    await prisma.$disconnect();
  });

  describe('chưa xác thực', () => {
    it.each(['/admin/permissions', '/me/permissions'])('GET %s → 401 UNAUTHORIZED', async (url) => {
      const res = await as(null).get(url);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
      expect(typeof res.body.message).toBe('string');
    });

    it('PUT công tắc → 401, công tắc không đổi', async () => {
      const res = await as(null).put(PUT_SWITCH, { enabled: true });
      expect(res.status).toBe(401);
      expect(await switchRow()).toBeNull();
    });

    it('/health vẫn 200 không cần danh tính', async () => {
      const res = await as(null).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', db: 'up' });
    });

    it('người dùng bị khóa → 401', async () => {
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

  describe('staff gửi thẳng yêu cầu quản trị', () => {
    it('GET /admin/permissions → 403 FORBIDDEN', async () => {
      const res = await as('T-STAFF-01').get('/admin/permissions');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('PUT bật công tắc → 403, công tắc không đổi', async () => {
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

    it('PUT công tắc → 403, công tắc không đổi', async () => {
      const res = await as(code).put(PUT_SWITCH, { enabled: true });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await switchRow()).toBeNull();
    });
  });

  it('GET /admin/permissions (hq) trả bảng quyền khớp shared, nhãn, vai trò, trạng thái công tắc', async () => {
    const res = await as('T-HQ-01').get('/admin/permissions');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      matrix: PERMISSION_MATRIX,
      labels: PERMISSION_LABELS_JA,
      roles: [...ROLES],
      settings: { staffCanCreateGroup: false },
    });
  });

  it('GET /me/permissions trả vai trò và phạm vi thực tế', async () => {
    const res = await as('T-AREA-01').get('/me/permissions');
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('area_admin');
    expect(res.body.permissions['account.manage']).toBe('region');
    expect(res.body.permissions['system.manage']).toBe('none');
  });

  it('hq bật công tắc → staff có quyền tạo nhóm ngay; tắt → mất ngay, trưởng cơ sở vẫn có', async () => {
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

  it.each([
    ['enabled là chữ "yes"', { enabled: 'yes' }],
    ['enabled là chuỗi "true"', { enabled: 'true' }],
    ['enabled là số 1', { enabled: 1 }],
    ['bỏ trống', {}],
    ['thừa trường', { enabled: true, x: 1 }],
  ])('hq gửi body sai (%s) → 400 VALIDATION, giá trị cũ giữ nguyên', async (_label, body) => {
    await as('T-HQ-01').put(PUT_SWITCH, { enabled: true }).expect(200);
    const res = await as('T-HQ-01').put(PUT_SWITCH, body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION');
    expect(await switchRow()).toEqual({ enabled: true });
  });
});

describe('App chạy thật (resolver mặc định)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('không lấy danh tính từ header: gửi header test vẫn 401', async () => {
    const res = await request(app.getHttpServer())
      .get('/me/permissions')
      .set(TEST_HEADER, 'T-HQ-01')
      .set('x-user-id', 'T-HQ-01');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('/health vẫn 200', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
  });
});
