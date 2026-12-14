import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { LocationsService } from '../src/locations/locations.service';
import { RoomPhoto } from '../src/rooms/room-photo.entity';
import { Room } from '../src/rooms/room.entity';
import { createTestApp, resetDb } from './helpers';

const PASSWORD = 'matkhau123';

interface Account {
  id: number;
  token: string;
}

// Quét sâu mọi khoá trong JSON (để chắc không lộ số điện thoại/email).
function allKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((v) => allKeys(v, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      allKeys(v, out);
    }
  }
  return out;
}

describe('Tìm phòng + chi tiết phòng (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let dataSource: DataSource;
  let landlord: Account;
  let landlord2: Account;
  let tenant: Account;
  let admin: Account;
  let seq = 0;

  beforeAll(async () => {
    app = await createTestApp();
    http = app.getHttpServer();
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDb(app);
    await app.get(LocationsService).seedFromFile();
    seq = 0;
    landlord = await register('chu@example.com', 'landlord', 'Chủ Trọ A');
    landlord2 = await register('chu2@example.com', 'landlord', 'Chủ Trọ B');
    tenant = await register('thue@example.com', 'tenant', 'Người Thuê');
    admin = await register('admin@example.com', 'tenant', 'Quản Trị');
    await dataSource.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [
      admin.id,
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  async function register(
    email: string,
    role: string,
    fullName: string,
  ): Promise<Account> {
    const res = await request(http)
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, fullName, phone: '0901234567', role })
      .expect(201);
    return { id: res.body.user.id, token: res.body.accessToken };
  }

  // Chèn thẳng vào DB để chủ động createdAt/trạng thái. Mặc định có 1 ảnh.
  async function seedRoom(
    overrides: Partial<Room> = {},
    photos: string[] = ['anh-0.png'],
  ): Promise<Room> {
    seq += 1;
    const repo = dataSource.getRepository(Room);
    const room = await repo.save(
      repo.create({
        ownerId: landlord.id,
        title: `Phòng số ${seq}`,
        description: 'Phòng sạch sẽ',
        price: 3_000_000,
        area: 20,
        provinceCode: '79',
        districtCode: '765',
        address: `${seq} Lê Quang Định`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, seq)),
        ...overrides,
      }),
    );
    if (photos.length > 0) {
      await dataSource.getRepository(RoomPhoto).insert(
        photos.map((filename, position) => ({
          roomId: room.id,
          filename,
          position,
        })),
      );
    }
    return room;
  }

  const search = (query: Record<string, string | number> = {}) =>
    request(http).get('/api/rooms').query(query);
  const detail = (id: number | string, token?: string) => {
    const req = request(http).get(`/api/rooms/${id}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const ids = (res: request.Response) =>
    res.body.items.map((item: { id: number }) => item.id);

  describe('GET /api/rooms', () => {
    it('trả RoomCardDto với ảnh đại diện = ảnh có position nhỏ nhất', async () => {
      const room = await seedRoom({}, ['dau.png', 'hai.png']);
      // Đảo thứ tự để chắc lấy theo position, không theo id.
      await dataSource.query(
        `UPDATE room_photo SET position = CASE filename WHEN 'dau.png' THEN 1 ELSE 0 END WHERE "roomId" = $1`,
        [room.id],
      );
      const res = await search().expect(200);
      expect(res.body).toEqual({
        items: [
          {
            id: room.id,
            title: 'Phòng số 1',
            price: 3_000_000,
            area: 20,
            districtName: 'Quận Bình Thạnh',
            provinceName: 'Thành phố Hồ Chí Minh',
            coverUrl: '/uploads/hai.png',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 12,
      });
    });

    it('chỉ phòng hiện công khai và còn trống', async () => {
      const ok = await seedRoom();
      await seedRoom({ hiddenByOwner: true });
      await seedRoom({ hiddenByAdmin: true });
      await seedRoom({ status: 'rented' });
      await seedRoom({ deletedAt: new Date() });
      await seedRoom({}, []); // không ảnh
      await seedRoom({ ownerId: landlord2.id });
      await dataSource.query(`UPDATE "user" SET "isLocked" = true WHERE id = $1`, [
        landlord2.id,
      ]);
      const res = await search().expect(200);
      expect(ids(res)).toEqual([ok.id]);
      expect(res.body.total).toBe(1);
    });

    it('lọc theo tỉnh và quận', async () => {
      const q1 = await seedRoom({ districtCode: '760' });
      const bt = await seedRoom({ districtCode: '765' });
      const hn = await seedRoom({ provinceCode: '01', districtCode: '001' });
      expect(ids(await search({ provinceCode: '79' }))).toEqual([bt.id, q1.id]);
      expect(ids(await search({ provinceCode: '01' }))).toEqual([hn.id]);
      expect(
        ids(await search({ provinceCode: '79', districtCode: '760' })),
      ).toEqual([q1.id]);
    });

    it('lọc theo khoảng giá (gồm cả hai đầu)', async () => {
      const a = await seedRoom({ price: 1_000_000 });
      const b = await seedRoom({ price: 2_000_000 });
      const c = await seedRoom({ price: 3_000_000 });
      expect(ids(await search({ priceMin: 2_000_000 }))).toEqual([c.id, b.id]);
      expect(ids(await search({ priceMax: 2_000_000 }))).toEqual([b.id, a.id]);
      expect(
        ids(await search({ priceMin: 2_000_000, priceMax: 2_000_000 })),
      ).toEqual([b.id]);
    });

    it('lọc theo khoảng diện tích', async () => {
      const a = await seedRoom({ area: 10 });
      const b = await seedRoom({ area: 25 });
      const c = await seedRoom({ area: 40 });
      expect(ids(await search({ areaMin: 20 }))).toEqual([c.id, b.id]);
      expect(ids(await search({ areaMax: 25 }))).toEqual([b.id, a.id]);
      expect(ids(await search({ areaMin: 20, areaMax: 30 }))).toEqual([b.id]);
    });

    it('từ khoá tìm trong tiêu đề, mô tả, địa chỉ (không phân biệt hoa thường)', async () => {
      const t = await seedRoom({ title: 'Phòng có GÁC LỬNG' });
      const d = await seedRoom({ description: 'Gần chợ, có gác lửng rộng' });
      const a = await seedRoom({ address: '5 đường Gác Lửng' });
      await seedRoom({ title: 'Phòng khác hẳn' });
      expect(ids(await search({ q: 'gác lửng' }))).toEqual([a.id, d.id, t.id]);
      expect(ids(await search({ q: '  GÁC LỬNG  ' }))).toEqual([a.id, d.id, t.id]);
    });

    it('q=50% chỉ khớp đúng chữ "50%", không coi % là ký tự đại diện', async () => {
      const hit = await seedRoom({ title: 'Giảm 50% tháng đầu' });
      await seedRoom({ title: 'Phòng 500 nghìn' });
      await seedRoom({ title: 'Phòng 50 mét' });
      expect(ids(await search({ q: '50%' }))).toEqual([hit.id]);
    });

    it('q=_ chỉ khớp dấu gạch dưới thật', async () => {
      const hit = await seedRoom({ title: 'Phòng mã P_01' });
      await seedRoom({ title: 'Phòng thường' });
      expect(ids(await search({ q: '_' }))).toEqual([hit.id]);
    });

    it('q chứa \\ khớp nguyên văn', async () => {
      const hit = await seedRoom({ title: 'Phòng A\\B' });
      await seedRoom({ title: 'Phòng AB' });
      expect(ids(await search({ q: 'A\\B' }))).toEqual([hit.id]);
    });

    it('sắp xếp mới nhất (mặc định), cùng thời điểm thì id lớn trước', async () => {
      const same = new Date(Date.UTC(2026, 5, 1));
      const a = await seedRoom({ createdAt: new Date(Date.UTC(2026, 0, 1)) });
      const b = await seedRoom({ createdAt: same });
      const c = await seedRoom({ createdAt: same });
      const d = await seedRoom({ createdAt: new Date(Date.UTC(2026, 2, 1)) });
      expect(ids(await search())).toEqual([c.id, b.id, d.id, a.id]);
      expect(ids(await search({ sort: 'newest' }))).toEqual([c.id, b.id, d.id, a.id]);
    });

    it('sắp xếp giá tăng / giảm, cùng giá thì id lớn trước', async () => {
      const a = await seedRoom({ price: 2_000_000 });
      const b = await seedRoom({ price: 1_000_000 });
      const c = await seedRoom({ price: 2_000_000 });
      const d = await seedRoom({ price: 3_000_000 });
      expect(ids(await search({ sort: 'price_asc' }))).toEqual([b.id, c.id, a.id, d.id]);
      expect(ids(await search({ sort: 'price_desc' }))).toEqual([d.id, c.id, a.id, b.id]);
    });

    it('phân trang 12/trang; trang 2; trang quá cuối → 200 rỗng', async () => {
      const rooms: Room[] = [];
      for (let i = 0; i < 14; i++) rooms.push(await seedRoom());
      const newestFirst = rooms.map((r) => r.id).reverse();

      const p1 = await search().expect(200);
      expect(ids(p1)).toEqual(newestFirst.slice(0, 12));
      expect(p1.body.total).toBe(14);

      const p2 = await search({ page: 2 }).expect(200);
      expect(ids(p2)).toEqual(newestFirst.slice(12));
      expect(p2.body).toMatchObject({ total: 14, page: 2, pageSize: 12 });

      const p3 = await search({ page: 3 }).expect(200);
      expect(p3.body).toEqual({ items: [], total: 14, page: 3, pageSize: 12 });
    });

    it('tham số rỗng bị bỏ qua', async () => {
      const room = await seedRoom();
      const res = await request(http)
        .get(
          '/api/rooms?provinceCode=&districtCode=&priceMin=&priceMax=&areaMin=&areaMax=&q=&sort=&page=',
        )
        .expect(200);
      expect(ids(res)).toEqual([room.id]);
    });

    it.each([
      [{ priceMin: '-1' }, 'Giá không hợp lệ'],
      [{ priceMax: 'abc' }, 'Giá không hợp lệ'],
      [{ priceMin: '1.5' }, 'Giá không hợp lệ'],
      [{ priceMin: '99999999999' }, 'Giá không hợp lệ'],
      [{ areaMin: '-3' }, 'Diện tích không hợp lệ'],
      [{ areaMax: 'x' }, 'Diện tích không hợp lệ'],
      [{ priceMin: '5', priceMax: '4' }, 'Khoảng giá không hợp lệ'],
      [{ areaMin: '30', areaMax: '20' }, 'Khoảng diện tích không hợp lệ'],
      [{ page: '0' }, 'Trang không hợp lệ'],
      [{ page: '-1' }, 'Trang không hợp lệ'],
      [{ page: 'abc' }, 'Trang không hợp lệ'],
      [{ sort: 'oldest' }, 'Cách sắp xếp không hợp lệ'],
      [{ districtCode: '765' }, 'Quận/huyện không thuộc tỉnh/thành đã chọn'],
      [
        { provinceCode: '79', districtCode: '001' },
        'Quận/huyện không thuộc tỉnh/thành đã chọn',
      ],
      [
        { provinceCode: '79', districtCode: '99999' },
        'Quận/huyện không thuộc tỉnh/thành đã chọn',
      ],
      [{ provinceCode: 'xx' }, 'Tỉnh/thành không hợp lệ'],
      [{ q: 'a'.repeat(101) }, 'Từ khoá tối đa 100 ký tự'],
    ])('%o → 400 %s', async (query, message) => {
      const res = await search(query as Record<string, string>);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(message);
    });

    it('không cần đăng nhập; gửi kèm token (hợp lệ hoặc hỏng) kết quả vẫn như nhau', async () => {
      const room = await seedRoom();
      for (const token of [tenant.token, landlord.token, admin.token, 'token-hong']) {
        const res = await search()
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(ids(res)).toEqual([room.id]);
      }
    });

    it('ký tự rỗng %00 trong từ khoá hoặc mã tỉnh → 400, không 500', async () => {
      const res = await request(http).get('/api/rooms?q=a%00b');
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Từ khoá không hợp lệ');
      const res2 = await request(http).get('/api/rooms?provinceCode=%00');
      expect(res2.status).toBe(400);
      expect(res2.body.message).toBe('Tỉnh/thành không hợp lệ');
    });

    it('tham số lặp lại (mảng) → 400, không 500', async () => {
      const res = await request(http).get('/api/rooms?page=1&page=2');
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Trang không hợp lệ');
      const res2 = await request(http).get('/api/rooms?q=a&q=b');
      expect(res2.status).toBe(400);
    });
  });

  describe('GET /api/rooms/:id', () => {
    it('phòng công khai: khách xem được, có ownerName, canBook=false; không lộ phone/email/hiddenBy*', async () => {
      const room = await seedRoom({}, ['b.png', 'a.png']);
      const res = await detail(room.id).expect(200);
      expect(res.body).toEqual({
        id: room.id,
        title: 'Phòng số 1',
        description: 'Phòng sạch sẽ',
        price: 3_000_000,
        area: 20,
        provinceCode: '79',
        provinceName: 'Thành phố Hồ Chí Minh',
        districtCode: '765',
        districtName: 'Quận Bình Thạnh',
        address: '1 Lê Quang Định',
        status: 'available',
        photos: [
          { id: expect.any(Number), url: '/uploads/b.png' },
          { id: expect.any(Number), url: '/uploads/a.png' },
        ],
        createdAt: expect.any(String),
        ownerName: 'Chủ Trọ A',
        canBook: false,
      });
      const keys = allKeys(res.body).map((k) => k.toLowerCase());
      for (const banned of ['phone', 'email', 'owner', 'ownerid', 'hiddenbyowner', 'hiddenbyadmin', 'passwordhash']) {
        expect(keys).not.toContain(banned);
      }
      expect(JSON.stringify(res.body)).not.toContain('0901234567');
      expect(JSON.stringify(res.body)).not.toContain('@example.com');
    });

    it('canBook: tenant=true; chủ phòng, chủ khác, admin = false', async () => {
      const room = await seedRoom();
      expect((await detail(room.id, tenant.token).expect(200)).body.canBook).toBe(true);
      expect((await detail(room.id, landlord.token).expect(200)).body.canBook).toBe(false);
      expect((await detail(room.id, landlord2.token).expect(200)).body.canBook).toBe(false);
      expect((await detail(room.id, admin.token).expect(200)).body.canBook).toBe(false);
    });

    it('phòng đã cho thuê vẫn 200, canBook=false kể cả với tenant', async () => {
      const room = await seedRoom({ status: 'rented' });
      const res = await detail(room.id, tenant.token).expect(200);
      expect(res.body.status).toBe('rented');
      expect(res.body.canBook).toBe(false);
      await detail(room.id).expect(200);
    });

    it.each([
      ['chủ ẩn', { hiddenByOwner: true }, ['a.png']],
      ['admin ẩn', { hiddenByAdmin: true }, ['a.png']],
      ['không có ảnh', {}, []],
    ])(
      'phòng %s: khách/tenant/chủ khác 404; chủ phòng và admin 200 (canBook=false)',
      async (_name, overrides, photos) => {
        const room = await seedRoom(overrides as Partial<Room>, photos as string[]);
        for (const token of [undefined, tenant.token, landlord2.token]) {
          const res = await detail(room.id, token);
          expect(res.status).toBe(404);
          expect(res.body.message).toBe('Không tìm thấy phòng');
        }
        for (const token of [landlord.token, admin.token]) {
          const res = await detail(room.id, token).expect(200);
          expect(res.body.canBook).toBe(false);
        }
      },
    );

    it('chủ phòng bị khoá: khách 404, admin 200', async () => {
      const room = await seedRoom();
      await dataSource.query(`UPDATE "user" SET "isLocked" = true WHERE id = $1`, [
        landlord.id,
      ]);
      await detail(room.id).expect(404);
      await detail(room.id, tenant.token).expect(404);
      // Token của chủ bị khoá bị coi là khách → 404.
      await detail(room.id, landlord.token).expect(404);
      await detail(room.id, admin.token).expect(200);
    });

    it('phòng đã xoá → 404 với mọi người', async () => {
      const room = await seedRoom({ deletedAt: new Date() });
      for (const token of [undefined, tenant.token, landlord.token, admin.token]) {
        const res = await detail(room.id, token);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Không tìm thấy phòng');
      }
    });

    it('id không tồn tại / không phải số → 404 Không tìm thấy phòng', async () => {
      for (const id of ['99999', 'abc', '0', '1.5']) {
        const res = await detail(id);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Không tìm thấy phòng');
      }
    });

    it('token hỏng → coi như khách (không 401)', async () => {
      const room = await seedRoom();
      const res = await detail(room.id, 'token-hong').expect(200);
      expect(res.body.canBook).toBe(false);
    });
  });
});
