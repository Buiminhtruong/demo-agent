import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppointmentEvent } from '../src/appointments/appointment-event.entity';
import { AppointmentStatus } from '../src/appointments/appointment-state';
import { Appointment } from '../src/appointments/appointment.entity';
import { Clock } from '../src/common/clock';
import { LocationsService } from '../src/locations/locations.service';
import { RoomPhoto } from '../src/rooms/room-photo.entity';
import { Room } from '../src/rooms/room.entity';
import { createTestApp, resetDb } from './helpers';

const PASSWORD = 'matkhau123';
const SLOT_MESSAGE = 'Giờ hẹn phải từ 7:00 đến 21:00, cách 30 phút, ở tương lai';
const DUPLICATE_MESSAGE = 'Bạn đã có lịch hẹn đang mở với phòng này';
const OVERDUE_MESSAGE = 'Lịch hẹn đã quá hạn';

// "Bây giờ" cố định cho cả file: 22/11/2026 10:00 giờ VN.
const NOW = new Date('2026-11-22T03:00:00Z');
const SLOT1 = '2026-11-23T02:30:00Z'; // 09:30 VN ngày mai
const SLOT2 = '2026-11-23T08:00:00Z'; // 15:00 VN ngày mai
const PAST = new Date('2026-11-21T02:30:00Z'); // 09:30 VN hôm qua
// Gọi không kèm token (khách). Không dùng undefined vì sẽ rơi vào token mặc định.
const GUEST = '';

interface Account {
  id: number;
  token: string;
}

describe('Lịch hẹn (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let dataSource: DataSource;
  const clock = { current: NOW, now: () => clock.current };
  let landlord: Account;
  let landlord2: Account;
  let tenant: Account;
  let tenant2: Account;
  let admin: Account;
  let seq = 0;

  beforeAll(async () => {
    app = await createTestApp((b) => b.overrideProvider(Clock).useValue(clock));
    http = app.getHttpServer();
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    clock.current = NOW;
    await resetDb(app);
    await app.get(LocationsService).seedFromFile();
    seq = 0;
    landlord = await register('chu@example.com', 'landlord', 'Chủ Trọ A', '0911111111');
    landlord2 = await register('chu2@example.com', 'landlord', 'Chủ Trọ B', '0922222222');
    tenant = await register('thue@example.com', 'tenant', 'Người Thuê', '0933333333');
    tenant2 = await register('thue2@example.com', 'tenant', 'Người Thuê Hai', '0944444444');
    admin = await register('admin@example.com', 'tenant', 'Quản Trị', '0955555555');
    await dataSource.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [admin.id]);
  });

  afterAll(async () => {
    await app.close();
  });

  async function register(
    email: string,
    role: string,
    fullName: string,
    phone: string,
  ): Promise<Account> {
    const res = await request(http)
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, fullName, phone, role })
      .expect(201);
    return { id: res.body.user.id, token: res.body.accessToken };
  }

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
        ...overrides,
      }),
    );
    if (photos.length > 0) {
      await dataSource.getRepository(RoomPhoto).insert(
        photos.map((filename, position) => ({ roomId: room.id, filename, position })),
      );
    }
    return room;
  }

  // Ghi thẳng DB (vd lịch quá hạn với giờ ở quá khứ).
  async function seedAppointment(
    values: Partial<Appointment> & { roomId: number; tenantId: number },
  ): Promise<Appointment> {
    const repo = dataSource.getRepository(Appointment);
    return repo.save(
      repo.create({
        scheduledAt: new Date(SLOT1),
        contactPhone: '0933333333',
        message: '',
        status: 'pending' as AppointmentStatus,
        ...values,
      }),
    );
  }

  const auth = (req: request.Test, token?: string) =>
    token ? req.set('Authorization', `Bearer ${token}`) : req;
  const book = (body: Record<string, unknown>, token: string | undefined = tenant.token) =>
    auth(request(http).post('/api/appointments'), token).send(body);
  const tenantAction = (id: number | string, action: string, token = tenant.token) =>
    auth(request(http).post(`/api/appointments/${id}/${action}`), token);
  const myList = (token: string | undefined = tenant.token) =>
    auth(request(http).get('/api/my/appointments'), token);
  const landlordList = (tab?: string, token: string | undefined = landlord.token) => {
    const req = request(http).get('/api/landlord/appointments');
    return auth(tab === undefined ? req : req.query({ tab }), token);
  };
  const landlordAction = (
    id: number | string,
    action: string,
    body: Record<string, unknown> = {},
    token: string | undefined = landlord.token,
  ) => auth(request(http).post(`/api/landlord/appointments/${id}/${action}`), token).send(body);
  const pendingCount = (token: string | undefined = landlord.token) =>
    auth(request(http).get('/api/landlord/appointments/pending-count'), token);
  const statusOf = async (id: number) =>
    (await dataSource.getRepository(Appointment).findOneByOrFail({ id })).status;

  const validBody = (roomId: number, extra: Record<string, unknown> = {}) => ({
    roomId,
    scheduledAt: SLOT1,
    contactPhone: '0933333333',
    message: 'Mình muốn xem buổi sáng',
    ...extra,
  });

  describe('POST /api/appointments (người thuê đặt lịch)', () => {
    it('tạo lịch → 201 TenantAppointmentDto, trạng thái pending, không có số chủ trọ; ghi event tạo', async () => {
      const room = await seedRoom({}, ['b.png', 'a.png']);
      const res = await book(validBody(room.id)).expect(201);
      expect(res.body).toEqual({
        id: expect.any(Number),
        room: { id: room.id, title: 'Phòng số 1', coverUrl: '/uploads/b.png' },
        scheduledAt: '2026-11-23T02:30:00.000Z',
        proposedAt: null,
        status: 'pending',
        isOverdue: false,
        declineReason: null,
        cancelReason: null,
        landlord: { fullName: 'Chủ Trọ A' },
      });
      expect(JSON.stringify(res.body)).not.toContain('0911111111');

      const saved = await dataSource.getRepository(Appointment).findOneByOrFail({ id: res.body.id });
      expect(saved).toMatchObject({
        tenantId: tenant.id,
        contactPhone: '0933333333',
        message: 'Mình muốn xem buổi sáng',
        status: 'pending',
      });
      const events = await dataSource.getRepository(AppointmentEvent).findBy({ appointmentId: saved.id });
      expect(events).toEqual([
        expect.objectContaining({ fromStatus: null, toStatus: 'pending', actorId: tenant.id }),
      ]);
    });

    it('nhận giờ có múi bất kỳ: T00:00Z = 07:00 VN hợp lệ; +07:00 hợp lệ', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const a = await book(validBody(r1.id, { scheduledAt: '2026-11-23T00:00:00Z' })).expect(201);
      expect(a.body.scheduledAt).toBe('2026-11-23T00:00:00.000Z');
      const b = await book(validBody(r2.id, { scheduledAt: '2026-11-23T21:00:00+07:00' })).expect(201);
      expect(b.body.scheduledAt).toBe('2026-11-23T14:00:00.000Z');
    });

    it('lời nhắn bỏ trống được (lưu chuỗi rỗng); đúng 500 ký tự được', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const a = await book({ roomId: r1.id, scheduledAt: SLOT1, contactPhone: '0933333333' }).expect(201);
      expect((await dataSource.getRepository(Appointment).findOneByOrFail({ id: a.body.id })).message).toBe('');
      await book(validBody(r2.id, { message: 'a'.repeat(500) })).expect(201);
    });

    it.each([
      ['21:30 VN', '2026-11-23T14:30:00Z'],
      ['06:30 VN', '2026-11-22T23:30:00Z'],
      ['giờ lẻ 09:15', '2026-11-23T02:15:00Z'],
      ['có giây', '2026-11-23T02:30:10Z'],
      ['quá khứ', '2026-11-21T02:30:00Z'],
      ['đúng bây giờ', '2026-11-22T03:00:00Z'],
      ['thiếu múi giờ', '2026-11-23T09:30:00'],
      ['chữ lạ', 'ngày mai'],
      ['số thay vì chuỗi', 1795000000000],
      ['bỏ trống', undefined],
    ])('giờ sai (%s) → 400 thông báo giờ hẹn', async (_name, scheduledAt) => {
      const room = await seedRoom();
      const res = await book(validBody(room.id, { scheduledAt }));
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(SLOT_MESSAGE);
    });

    it.each([
      [{ contactPhone: undefined }, 'Vui lòng nhập số điện thoại'],
      [{ contactPhone: '' }, 'Số điện thoại phải gồm 9–11 chữ số'],
      [{ contactPhone: '09abc' }, 'Số điện thoại phải gồm 9–11 chữ số'],
      [{ contactPhone: '091234567890' }, 'Số điện thoại phải gồm 9–11 chữ số'],
      [{ message: 'a'.repeat(501) }, 'Lời nhắn tối đa 500 ký tự'],
      [{ roomId: 'abc' }, 'Phòng không hợp lệ'],
      [{ roomId: undefined }, 'Phòng không hợp lệ'],
    ])('dữ liệu sai %o → 400 %s', async (extra, message) => {
      const room = await seedRoom();
      const res = await book(validBody(room.id, extra));
      expect(res.status).toBe(400);
      expect([res.body.message].flat()).toContain(message);
    });

    it.each([
      ['chủ ẩn', { hiddenByOwner: true }, ['a.png']],
      ['admin ẩn', { hiddenByAdmin: true }, ['a.png']],
      ['đã cho thuê', { status: 'rented' }, ['a.png']],
      ['không có ảnh', {}, []],
      ['đã xoá', { deletedAt: new Date('2026-11-01T00:00:00Z') }, ['a.png']],
    ])('phòng %s → 400 (không nhận lịch)', async (_name, overrides, photos) => {
      const room = await seedRoom(overrides as Partial<Room>, photos as string[]);
      const res = await book(validBody(room.id));
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Phòng này hiện không nhận lịch hẹn');
    });

    it('phòng không tồn tại → 400; chủ phòng bị khoá → 400', async () => {
      expect((await book(validBody(99999))).status).toBe(400);
      const room = await seedRoom();
      await dataSource.query(`UPDATE "user" SET "isLocked" = true WHERE id = $1`, [landlord.id]);
      expect((await book(validBody(room.id))).status).toBe(400);
    });

    it('đã có lịch đang mở với phòng → 409; huỷ xong thì đặt lại được', async () => {
      const room = await seedRoom();
      const first = await book(validBody(room.id)).expect(201);
      const dup = await book(validBody(room.id, { scheduledAt: SLOT2 }));
      expect(dup.status).toBe(409);
      expect(dup.body.message).toBe(DUPLICATE_MESSAGE);

      await tenantAction(first.body.id, 'cancel').expect(200);
      await book(validBody(room.id, { scheduledAt: SLOT2 })).expect(201);
      // Người thuê khác vẫn đặt cùng phòng, cùng giờ được (không chặn trùng giờ).
      await book(validBody(room.id), tenant2.token).expect(201);
    });

    it('lịch đã đồng ý / đề xuất lại cũng tính là đang mở → 409', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      await seedAppointment({ roomId: r1.id, tenantId: tenant.id, status: 'accepted' });
      await seedAppointment({
        roomId: r2.id,
        tenantId: tenant.id,
        status: 'rescheduled',
        proposedAt: new Date(SLOT2),
      });
      expect((await book(validBody(r1.id))).status).toBe(409);
      expect((await book(validBody(r2.id))).status).toBe(409);
    });

    it('lịch đã từ chối không chặn đặt lại', async () => {
      const room = await seedRoom();
      await seedAppointment({ roomId: room.id, tenantId: tenant.id, status: 'declined' });
      await book(validBody(room.id)).expect(201);
    });

    it('bấm gửi 2 lần cùng lúc → đúng 1 lịch được tạo, lần kia 409', async () => {
      const room = await seedRoom();
      const results = await Promise.all([book(validBody(room.id)), book(validBody(room.id))]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await dataSource.getRepository(Appointment).countBy({ roomId: room.id })).toBe(1);
    });

    it('quyền: khách 401, chủ trọ 403, admin 403', async () => {
      const room = await seedRoom();
      expect((await book(validBody(room.id), GUEST)).status).toBe(401);
      expect((await book(validBody(room.id), landlord.token)).status).toBe(403);
      expect((await book(validBody(room.id), admin.token)).status).toBe(403);
      expect(await dataSource.getRepository(Appointment).count()).toBe(0);
    });
  });

  describe('GET /api/my/appointments', () => {
    it('chỉ lịch của mình, mới nhất trước', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const a = await book(validBody(r1.id)).expect(201);
      const b = await book(validBody(r2.id)).expect(201);
      await book(validBody(r1.id), tenant2.token).expect(201);
      const res = await myList().expect(200);
      expect(res.body.map((x: { id: number }) => x.id)).toEqual([b.body.id, a.body.id]);
    });

    it('danh sách rỗng → []', async () => {
      expect((await myList().expect(200)).body).toEqual([]);
    });

    it('số chủ trọ chỉ có khi lịch đã đồng ý', async () => {
      const statuses: AppointmentStatus[] = ['pending', 'rescheduled', 'accepted', 'declined', 'cancelled'];
      for (const status of statuses) {
        const room = await seedRoom();
        await seedAppointment({
          roomId: room.id,
          tenantId: tenant.id,
          status,
          proposedAt: status === 'rescheduled' ? new Date(SLOT2) : null,
          declineReason: status === 'declined' ? 'Phòng đã có người cọc' : null,
        });
      }
      const res = await myList().expect(200);
      for (const item of res.body) {
        if (item.status === 'accepted') {
          expect(item.landlord).toEqual({ fullName: 'Chủ Trọ A', phone: '0911111111' });
        } else {
          expect(item.landlord).toEqual({ fullName: 'Chủ Trọ A' });
          expect(JSON.stringify(item)).not.toContain('0911111111');
        }
      }
      expect(res.body.find((x: { status: string }) => x.status === 'declined').declineReason).toBe(
        'Phòng đã có người cọc',
      );
    });

    it('isOverdue: lịch chờ có giờ đã qua → true', async () => {
      const room = await seedRoom();
      await seedAppointment({ roomId: room.id, tenantId: tenant.id, scheduledAt: PAST });
      const res = await myList().expect(200);
      expect(res.body[0]).toMatchObject({ status: 'pending', isOverdue: true });
    });

    it('quyền: khách 401, chủ trọ 403, admin 403', async () => {
      expect((await myList(GUEST)).status).toBe(401);
      expect((await myList(landlord.token)).status).toBe(403);
      expect((await myList(admin.token)).status).toBe(403);
    });
  });

  describe('luồng đầy đủ', () => {
    it('tạo → chủ đề xuất giờ khác → người thuê đồng ý giờ mới → thấy số chủ trọ; event ghi đủ', async () => {
      const room = await seedRoom();
      const created = await book(validBody(room.id)).expect(201);
      const id = created.body.id;

      const rescheduled = await landlordAction(id, 'reschedule', { proposedAt: SLOT2 }).expect(200);
      expect(rescheduled.body).toMatchObject({
        id,
        status: 'rescheduled',
        scheduledAt: '2026-11-23T02:30:00.000Z',
        proposedAt: '2026-11-23T08:00:00.000Z',
      });

      const mid = (await myList().expect(200)).body[0];
      expect(mid).toMatchObject({ status: 'rescheduled', proposedAt: '2026-11-23T08:00:00.000Z' });
      expect(mid.landlord).toEqual({ fullName: 'Chủ Trọ A' });

      const accepted = await tenantAction(id, 'accept-reschedule').expect(200);
      expect(accepted.body).toMatchObject({
        id,
        status: 'accepted',
        scheduledAt: '2026-11-23T08:00:00.000Z',
        proposedAt: null,
        landlord: { fullName: 'Chủ Trọ A', phone: '0911111111' },
      });

      const events = await dataSource
        .getRepository(AppointmentEvent)
        .find({ where: { appointmentId: id }, order: { id: 'ASC' } });
      expect(events.map((e) => [e.fromStatus, e.toStatus, e.actorId])).toEqual([
        [null, 'pending', tenant.id],
        ['pending', 'rescheduled', landlord.id],
        ['rescheduled', 'accepted', tenant.id],
      ]);
      expect(events[1].at.toISOString()).toBe(NOW.toISOString());
    });

    it('chủ đồng ý → người thuê thấy số chủ trọ; chủ trọ thấy số liên hệ của người thuê', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id, { contactPhone: '0987654321' })).expect(201);
      const pendingTab = await landlordList('pending').expect(200);
      expect(pendingTab.body[0].tenant).toEqual({ fullName: 'Người Thuê', phone: '0987654321' });

      const res = await landlordAction(body.id, 'accept').expect(200);
      expect(res.body).toEqual({
        appointment: expect.objectContaining({ id: body.id, status: 'accepted' }),
        overlapWarning: false,
      });
      expect((await landlordList('accepted').expect(200)).body.map((x: { id: number }) => x.id)).toEqual([body.id]);
      expect((await landlordList('pending').expect(200)).body).toEqual([]);
      const mine = (await myList().expect(200)).body[0];
      expect(mine).toMatchObject({ status: 'accepted', landlord: { phone: '0911111111' } });
    });
  });

  describe('thao tác của người thuê', () => {
    it('huỷ lịch chờ → cancelled; huỷ lần nữa → 409', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      const res = await tenantAction(body.id, 'cancel').expect(200);
      expect(res.body).toMatchObject({ status: 'cancelled', cancelReason: null });
      expect((await tenantAction(body.id, 'cancel')).status).toBe(409);
    });

    it('huỷ lịch đã đồng ý được; huỷ lịch quá hạn vẫn được', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id, status: 'accepted' });
      await tenantAction(a.id, 'cancel').expect(200);
      const room2 = await seedRoom();
      const b = await seedAppointment({ roomId: room2.id, tenantId: tenant.id, scheduledAt: PAST });
      await tenantAction(b.id, 'cancel').expect(200);
      expect(await statusOf(b.id)).toBe('cancelled');
    });

    it('từ chối giờ mới → cancelled', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({
        roomId: room.id,
        tenantId: tenant.id,
        status: 'rescheduled',
        proposedAt: new Date(SLOT2),
      });
      const res = await tenantAction(a.id, 'decline-reschedule').expect(200);
      expect(res.body.status).toBe('cancelled');
    });

    it('đồng ý / từ chối giờ mới khi lịch chưa đề xuất lại → 409', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      expect((await tenantAction(a.id, 'accept-reschedule')).status).toBe(409);
      expect((await tenantAction(a.id, 'decline-reschedule')).status).toBe(409);
      expect(await statusOf(a.id)).toBe('pending');
    });

    it('giờ chủ đề xuất đã qua → đồng ý 409 quá hạn, từ chối vẫn được', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({
        roomId: room.id,
        tenantId: tenant.id,
        status: 'rescheduled',
        proposedAt: PAST,
      });
      const res = await tenantAction(a.id, 'accept-reschedule');
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(OVERDUE_MESSAGE);
      await tenantAction(a.id, 'decline-reschedule').expect(200);
    });

    it('người thuê khác huỷ → 404; id không tồn tại/không phải số → 404', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      for (const action of ['cancel', 'accept-reschedule', 'decline-reschedule']) {
        const res = await tenantAction(body.id, action, tenant2.token);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Không tìm thấy lịch hẹn');
      }
      expect((await tenantAction(99999, 'cancel')).status).toBe(404);
      expect((await tenantAction('abc', 'cancel')).status).toBe(404);
      expect(await statusOf(body.id)).toBe('pending');
    });

    it('quyền: khách 401, chủ trọ 403, admin 403', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      expect((await request(http).post(`/api/appointments/${body.id}/cancel`)).status).toBe(401);
      expect((await tenantAction(body.id, 'cancel', landlord.token)).status).toBe(403);
      expect((await tenantAction(body.id, 'cancel', admin.token)).status).toBe(403);
      expect(await statusOf(body.id)).toBe('pending');
    });
  });

  describe('chủ trọ: danh sách 3 tab', () => {
    it('pending = pending + rescheduled; accepted; closed = declined + cancelled; mặc định pending', async () => {
      const ids: Record<string, number> = {};
      for (const status of ['pending', 'rescheduled', 'accepted', 'declined', 'cancelled'] as AppointmentStatus[]) {
        const room = await seedRoom();
        ids[status] = (
          await seedAppointment({
            roomId: room.id,
            tenantId: tenant.id,
            status,
            proposedAt: status === 'rescheduled' ? new Date(SLOT2) : null,
          })
        ).id;
      }
      const idsOf = (res: request.Response) => res.body.map((x: { id: number }) => x.id).sort();
      expect(idsOf(await landlordList('pending').expect(200))).toEqual([ids.pending, ids.rescheduled].sort());
      expect(idsOf(await landlordList().expect(200))).toEqual([ids.pending, ids.rescheduled].sort());
      expect(idsOf(await landlordList('accepted').expect(200))).toEqual([ids.accepted]);
      expect(idsOf(await landlordList('closed').expect(200))).toEqual([ids.declined, ids.cancelled].sort());
    });

    it('trả LandlordAppointmentDto đủ trường', async () => {
      const room = await seedRoom({}, ['x.png']);
      const { body } = await book(validBody(room.id)).expect(201);
      const res = await landlordList('pending').expect(200);
      expect(res.body).toEqual([
        {
          id: body.id,
          room: { id: room.id, title: 'Phòng số 1', coverUrl: '/uploads/x.png' },
          tenant: { fullName: 'Người Thuê', phone: '0933333333' },
          scheduledAt: '2026-11-23T02:30:00.000Z',
          proposedAt: null,
          message: 'Mình muốn xem buổi sáng',
          status: 'pending',
          isOverdue: false,
          overlapsAccepted: false,
        },
      ]);
    });

    it('chủ trọ khác không thấy lịch của phòng mình ở cả 3 tab', async () => {
      const room = await seedRoom();
      await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      await seedAppointment({ roomId: room.id, tenantId: tenant2.id, status: 'accepted' });
      for (const tab of ['pending', 'accepted', 'closed']) {
        expect((await landlordList(tab, landlord2.token).expect(200)).body).toEqual([]);
      }
    });

    it('tab sai → 400', async () => {
      const res = await landlordList('all');
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Tab không hợp lệ');
    });

    it('quyền: khách 401, người thuê 403, admin 403', async () => {
      expect((await landlordList('pending', GUEST)).status).toBe(401);
      expect((await landlordList('pending', tenant.token)).status).toBe(403);
      expect((await landlordList('pending', admin.token)).status).toBe(403);
    });
  });

  describe('chủ trọ: đồng ý / từ chối / đề xuất giờ khác', () => {
    it('từ chối kèm lý do → closed; người thuê thấy lý do', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      const res = await landlordAction(body.id, 'decline', { reason: '  Phòng đã có người cọc ' }).expect(200);
      expect(res.body.status).toBe('declined');
      expect((await myList().expect(200)).body[0]).toMatchObject({
        status: 'declined',
        declineReason: 'Phòng đã có người cọc',
      });
      expect((await landlordList('closed').expect(200)).body.map((x: { id: number }) => x.id)).toEqual([body.id]);
    });

    it('từ chối không lý do → declineReason null; lý do 200 ký tự được, 201 → 400', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const a = await seedAppointment({ roomId: r1.id, tenantId: tenant.id });
      const b = await seedAppointment({ roomId: r2.id, tenantId: tenant.id });
      await landlordAction(a.id, 'decline').expect(200);
      expect((await dataSource.getRepository(Appointment).findOneByOrFail({ id: a.id })).declineReason).toBeNull();
      const tooLong = await landlordAction(b.id, 'decline', { reason: 'a'.repeat(201) });
      expect(tooLong.status).toBe(400);
      expect([tooLong.body.message].flat()).toContain('Lý do tối đa 200 ký tự');
      await landlordAction(b.id, 'decline', { reason: 'a'.repeat(200) }).expect(200);
    });

    it('đề xuất giờ sai → 400 thông báo giờ hẹn', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      for (const proposedAt of ['2026-11-23T14:30:00Z', '2026-11-21T02:30:00Z', undefined]) {
        const res = await landlordAction(a.id, 'reschedule', { proposedAt });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(SLOT_MESSAGE);
      }
      expect(await statusOf(a.id)).toBe('pending');
    });

    it('bước cấm: đồng ý lịch đã đồng ý, từ chối lịch đã đồng ý, đề xuất lại lịch đã đề xuất → 409', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const a = await seedAppointment({ roomId: r1.id, tenantId: tenant.id, status: 'accepted' });
      const b = await seedAppointment({
        roomId: r2.id,
        tenantId: tenant.id,
        status: 'rescheduled',
        proposedAt: new Date(SLOT2),
      });
      expect((await landlordAction(a.id, 'accept')).status).toBe(409);
      expect((await landlordAction(a.id, 'decline')).status).toBe(409);
      expect((await landlordAction(b.id, 'reschedule', { proposedAt: SLOT1 })).status).toBe(409);
      expect((await landlordAction(b.id, 'accept')).status).toBe(409);
    });

    it('lịch quá hạn (ghi DB với giờ quá khứ): đồng ý / đề xuất lại 409 "Lịch hẹn đã quá hạn"; từ chối vẫn được', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id, scheduledAt: PAST });
      const list = await landlordList('pending').expect(200);
      expect(list.body[0]).toMatchObject({ id: a.id, isOverdue: true });

      const acc = await landlordAction(a.id, 'accept');
      expect(acc.status).toBe(409);
      expect(acc.body.message).toBe(OVERDUE_MESSAGE);
      const res = await landlordAction(a.id, 'reschedule', { proposedAt: SLOT2 });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(OVERDUE_MESSAGE);
      expect(await statusOf(a.id)).toBe('pending');
      await landlordAction(a.id, 'decline').expect(200);
    });

    it('lịch hợp lệ lúc đặt nhưng thời gian trôi qua giờ hẹn → quá hạn, không đồng ý được', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      clock.current = new Date('2026-11-23T02:30:01Z'); // qua giờ hẹn 1 giây
      expect((await landlordAction(body.id, 'accept')).body.message).toBe(OVERDUE_MESSAGE);
    });

    it('biên: đúng giờ hẹn (giờ hẹn = bây giờ) → chưa quá hạn, vẫn đồng ý được và vẫn được đếm', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      clock.current = new Date('2026-11-23T02:30:00Z');
      expect((await landlordList('pending').expect(200)).body[0].isOverdue).toBe(false);
      expect((await pendingCount().expect(200)).body).toEqual({ count: 1 });
      const myRooms = await request(http)
        .get('/api/my/rooms')
        .set('Authorization', `Bearer ${landlord.token}`)
        .expect(200);
      expect(myRooms.body[0].pendingAppointmentCount).toBe(1);
      await landlordAction(body.id, 'accept').expect(200);
    });

    it('chủ trọ B xử lý lịch của chủ A → 404, lịch không đổi', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      for (const [action, body] of [
        ['accept', {}],
        ['decline', {}],
        ['reschedule', { proposedAt: SLOT2 }],
      ] as const) {
        const res = await landlordAction(a.id, action, body, landlord2.token);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Không tìm thấy lịch hẹn');
      }
      expect((await landlordAction(99999, 'accept')).status).toBe(404);
      expect((await landlordAction('abc', 'accept')).status).toBe(404);
      expect(await statusOf(a.id)).toBe('pending');
    });

    it('quyền: khách 401, người thuê 403, admin 403', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      expect((await landlordAction(a.id, 'accept', {}, GUEST)).status).toBe(401);
      expect((await landlordAction(a.id, 'accept', {}, tenant.token)).status).toBe(403);
      expect((await landlordAction(a.id, 'accept', {}, admin.token)).status).toBe(403);
      expect(await statusOf(a.id)).toBe('pending');
    });

    it('bấm đồng ý và từ chối cùng lúc → chỉ một thao tác thành công', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      const results = await Promise.all([
        landlordAction(a.id, 'accept'),
        landlordAction(a.id, 'decline'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const events = await dataSource.getRepository(AppointmentEvent).findBy({ appointmentId: a.id });
      expect(events).toHaveLength(1);
      expect(events[0].toStatus).toBe(await statusOf(a.id));
    });
  });

  describe('trùng giờ (overlapsAccepted / overlapWarning)', () => {
    it('lịch chờ cùng giờ với lịch đã đồng ý ở phòng khác của mình → cảnh báo; đồng ý vẫn được', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const accepted = await seedAppointment({ roomId: r1.id, tenantId: tenant.id, status: 'accepted' });
      const same = await seedAppointment({ roomId: r2.id, tenantId: tenant2.id });
      const other = await seedAppointment({ roomId: r1.id, tenantId: tenant2.id, scheduledAt: new Date(SLOT2) });

      const list = (await landlordList('pending').expect(200)).body;
      const byId = (id: number) => list.find((x: { id: number }) => x.id === id);
      expect(byId(same.id).overlapsAccepted).toBe(true);
      expect(byId(other.id).overlapsAccepted).toBe(false);
      // Lịch đã đồng ý duy nhất ở giờ đó không tự trùng với chính nó.
      expect((await landlordList('accepted').expect(200)).body[0]).toMatchObject({
        id: accepted.id,
        overlapsAccepted: false,
      });

      const res = await landlordAction(same.id, 'accept').expect(200);
      expect(res.body.overlapWarning).toBe(true);
      expect(res.body.appointment.overlapsAccepted).toBe(true);
      const noOverlap = await landlordAction(other.id, 'accept').expect(200);
      expect(noOverlap.body.overlapWarning).toBe(false);
    });

    it('lịch đã đồng ý của chủ trọ khác cùng giờ không tính', async () => {
      const mine = await seedRoom();
      const theirs = await seedRoom({ ownerId: landlord2.id });
      await seedAppointment({ roomId: theirs.id, tenantId: tenant.id, status: 'accepted' });
      const a = await seedAppointment({ roomId: mine.id, tenantId: tenant2.id });
      expect((await landlordList('pending').expect(200)).body[0].overlapsAccepted).toBe(false);
      expect((await landlordAction(a.id, 'accept').expect(200)).body.overlapWarning).toBe(false);
    });
  });

  describe('GET /api/landlord/appointments/pending-count', () => {
    it('chỉ đếm lịch pending chưa quá hạn của phòng mình', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      const theirs = await seedRoom({ ownerId: landlord2.id });
      await seedAppointment({ roomId: r1.id, tenantId: tenant.id });
      await seedAppointment({ roomId: r2.id, tenantId: tenant.id });
      await seedAppointment({ roomId: r1.id, tenantId: tenant2.id, scheduledAt: PAST }); // quá hạn
      await seedAppointment({ roomId: r2.id, tenantId: tenant2.id, status: 'rescheduled', proposedAt: new Date(SLOT2) });
      await seedAppointment({ roomId: theirs.id, tenantId: tenant.id });
      expect((await pendingCount().expect(200)).body).toEqual({ count: 2 });
      expect((await pendingCount(landlord2.token).expect(200)).body).toEqual({ count: 1 });
    });

    it('đồng ý một lịch → số giảm 1', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      await seedAppointment({ roomId: room.id, tenantId: tenant2.id });
      expect((await pendingCount()).body.count).toBe(2);
      await landlordAction(a.id, 'accept').expect(200);
      expect((await pendingCount()).body.count).toBe(1);
    });

    it('quyền: khách 401, người thuê 403, admin 403', async () => {
      expect((await pendingCount(GUEST)).status).toBe(401);
      expect((await pendingCount(tenant.token)).status).toBe(403);
      expect((await pendingCount(admin.token)).status).toBe(403);
    });
  });

  describe('phòng không còn hiển thị', () => {
    it('xoá mềm phòng → lịch đang mở thành cancelled với lý do; lịch đã đóng giữ nguyên; event hệ thống', async () => {
      const room = await seedRoom();
      const keep = await seedRoom();
      const pending = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      const resch = await seedAppointment({
        roomId: room.id,
        tenantId: tenant2.id,
        status: 'rescheduled',
        proposedAt: new Date(SLOT2),
      });
      const declined = await seedAppointment({ roomId: room.id, tenantId: tenant.id, status: 'declined' });
      const acc = await seedAppointment({ roomId: room.id, tenantId: admin.id, status: 'accepted' });
      const otherRoom = await seedAppointment({ roomId: keep.id, tenantId: tenant.id });

      await request(http)
        .delete(`/api/my/rooms/${room.id}`)
        .set('Authorization', `Bearer ${landlord.token}`)
        .expect(204);

      const repo = dataSource.getRepository(Appointment);
      for (const a of [pending, resch, acc]) {
        expect(await repo.findOneByOrFail({ id: a.id })).toMatchObject({
          status: 'cancelled',
          cancelReason: 'Phòng không còn hiển thị',
        });
        const events = await dataSource.getRepository(AppointmentEvent).findBy({ appointmentId: a.id });
        expect(events).toEqual([
          expect.objectContaining({ fromStatus: a.status, toStatus: 'cancelled', actorId: null }),
        ]);
      }
      expect(await repo.findOneByOrFail({ id: declined.id })).toMatchObject({
        status: 'declined',
        cancelReason: null,
      });
      expect(await statusOf(otherRoom.id)).toBe('pending');

      // Người thuê thấy lịch đã huỷ kèm lý do.
      const mine = (await myList().expect(200)).body;
      expect(mine.find((x: { id: number }) => x.id === pending.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Phòng không còn hiển thị',
      });
      // Phòng đã xoá biến mất khỏi trang của chủ trọ.
      const closed = (await landlordList('closed').expect(200)).body;
      expect(closed).toEqual([]);
    });

    it('xoá phòng của người khác → 404 và lịch không bị huỷ', async () => {
      const room = await seedRoom();
      const a = await seedAppointment({ roomId: room.id, tenantId: tenant.id });
      await request(http)
        .delete(`/api/my/rooms/${room.id}`)
        .set('Authorization', `Bearer ${landlord2.token}`)
        .expect(404);
      expect(await statusOf(a.id)).toBe('pending');
    });

    it('chủ ẩn phòng / đánh dấu đã thuê: lịch cũ vẫn xử lý được, tạo mới 400', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      await dataSource.getRepository(Room).update({ id: room.id }, { hiddenByOwner: true, status: 'rented' });
      expect((await book(validBody(room.id), tenant2.token)).status).toBe(400);
      expect((await landlordList('pending').expect(200)).body.map((x: { id: number }) => x.id)).toEqual([body.id]);
      await landlordAction(body.id, 'accept').expect(200);
      await tenantAction(body.id, 'cancel').expect(200);
    });

    it('GET /api/my/rooms trả số lịch chờ thật (pending, chưa quá hạn) từng phòng', async () => {
      const r1 = await seedRoom();
      const r2 = await seedRoom();
      await seedAppointment({ roomId: r1.id, tenantId: tenant.id });
      await seedAppointment({ roomId: r1.id, tenantId: tenant2.id });
      await seedAppointment({ roomId: r1.id, tenantId: admin.id, scheduledAt: PAST });
      await seedAppointment({ roomId: r2.id, tenantId: tenant.id, status: 'accepted' });
      const res = await request(http)
        .get('/api/my/rooms')
        .set('Authorization', `Bearer ${landlord.token}`)
        .expect(200);
      const count = (id: number) =>
        res.body.find((x: { id: number }) => x.id === id).pendingAppointmentCount;
      expect(count(r1.id)).toBe(2);
      expect(count(r2.id)).toBe(0);
    });
  });

  describe('GET /api/rooms/:id với người thuê có lịch hẹn', () => {
    it('phòng sau đó bị chủ ẩn: người thuê có lịch 200; người thuê không có lịch 404', async () => {
      const room = await seedRoom();
      await book(validBody(room.id)).expect(201);
      await dataSource.getRepository(Room).update({ id: room.id }, { hiddenByOwner: true });
      const res = await request(http)
        .get(`/api/rooms/${room.id}`)
        .set('Authorization', `Bearer ${tenant.token}`)
        .expect(200);
      expect(res.body.canBook).toBe(false);
      await request(http)
        .get(`/api/rooms/${room.id}`)
        .set('Authorization', `Bearer ${tenant2.token}`)
        .expect(404);
      await request(http).get(`/api/rooms/${room.id}`).expect(404);
    });

    it.each(['pending', 'rescheduled', 'accepted'] as AppointmentStatus[])(
      'phòng bị ẩn (chủ / admin): người thuê có lịch đang mở (%s) xem được',
      async (status) => {
        for (const hidden of [{ hiddenByOwner: true }, { hiddenByAdmin: true }]) {
          const room = await seedRoom(hidden);
          await seedAppointment({
            roomId: room.id,
            tenantId: tenant.id,
            status,
            proposedAt: status === 'rescheduled' ? new Date(SLOT2) : null,
          });
          await request(http)
            .get(`/api/rooms/${room.id}`)
            .set('Authorization', `Bearer ${tenant.token}`)
            .expect(200);
        }
      },
    );

    it.each(['declined', 'cancelled'] as AppointmentStatus[])(
      'phòng bị ẩn (chủ / admin): người thuê chỉ có lịch đã đóng (%s) → 404',
      async (status) => {
        for (const hidden of [{ hiddenByOwner: true }, { hiddenByAdmin: true }]) {
          const room = await seedRoom(hidden);
          await seedAppointment({ roomId: room.id, tenantId: tenant.id, status });
          const res = await request(http)
            .get(`/api/rooms/${room.id}`)
            .set('Authorization', `Bearer ${tenant.token}`);
          expect(res.status).toBe(404);
          expect(res.body.message).toBe('Không tìm thấy phòng');
        }
      },
    );

    it('người thuê huỷ lịch xong → không còn xem được phòng đã bị ẩn', async () => {
      const room = await seedRoom();
      const { body } = await book(validBody(room.id)).expect(201);
      await dataSource.getRepository(Room).update({ id: room.id }, { hiddenByOwner: true });
      const view = () =>
        request(http).get(`/api/rooms/${room.id}`).set('Authorization', `Bearer ${tenant.token}`);
      expect((await view()).status).toBe(200);
      await tenantAction(body.id, 'cancel').expect(200);
      expect((await view()).status).toBe(404);
    });

    it('phòng đã xoá: kể cả người thuê có lịch → 404', async () => {
      const room = await seedRoom({ deletedAt: new Date('2026-11-01T00:00:00Z') });
      await seedAppointment({ roomId: room.id, tenantId: tenant.id, status: 'accepted' });
      await request(http)
        .get(`/api/rooms/${room.id}`)
        .set('Authorization', `Bearer ${tenant.token}`)
        .expect(404);
    });
  });
});
