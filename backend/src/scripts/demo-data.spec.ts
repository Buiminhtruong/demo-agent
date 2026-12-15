import { isOverdue, OPEN_STATUSES } from '../appointments/appointment-state';
import { isValidSlot, vnMinuteOfDay } from '../common/vn-time';
import {
  buildDemoAppointments,
  DEMO_PASSWORD,
  DEMO_ROOMS,
  DEMO_USERS,
  vnSlot,
} from './demo-data';

// Giờ giả: 2026-12-15 08:20 VN (= 01:20 UTC) và vài mốc khác trong ngày.
const NOWS = [
  new Date('2026-12-15T01:20:00Z'), // 08:20 VN
  new Date('2026-12-14T17:05:00Z'), // 00:05 VN ngày 15
  new Date('2026-12-15T16:59:00Z'), // 23:59 VN ngày 15
];

describe('vnSlot', () => {
  it('đổi giờ VN sang thời điểm tuyệt đối (09:30 VN = 02:30Z)', () => {
    const at = vnSlot(new Date('2026-12-15T01:20:00Z'), 1, '09:30');
    expect(at.toISOString()).toBe('2026-12-16T02:30:00.000Z');
  });

  it('tính ngày theo giờ VN, không theo UTC (23:59 VN vẫn là ngày 15)', () => {
    const at = vnSlot(new Date('2026-12-15T16:59:00Z'), 0, '07:00');
    expect(at.toISOString()).toBe('2026-12-15T00:00:00.000Z');
  });

  it('nhận hai mốc biên 07:00 và 21:00', () => {
    const now = NOWS[0];
    expect(vnMinuteOfDay(vnSlot(now, 1, '07:00'))).toBe(7 * 60);
    expect(vnMinuteOfDay(vnSlot(now, 1, '21:00'))).toBe(21 * 60);
  });

  it.each(['06:30', '21:30', '09:15', '9:30', 'abc'])(
    'từ chối giờ không hợp lệ %s',
    (hhmm) => {
      expect(() => vnSlot(NOWS[0], 1, hhmm)).toThrow();
    },
  );
});

describe('buildDemoAppointments', () => {
  it.each(NOWS)('đủ 5 trạng thái, quá hạn đúng, lịch tương lai đúng slot (%s)', (now) => {
    const list = buildDemoAppointments(now);
    expect(new Set(list.map((a) => a.status))).toEqual(
      new Set(['pending', 'rescheduled', 'accepted', 'declined', 'cancelled']),
    );

    const overdue = list.filter((a) => isOverdue(a, now));
    expect(overdue.map((a) => a.label)).toEqual(['chờ (quá hạn)']);
    expect(overdue[0].status).toBe('pending');

    for (const a of list) {
      for (const at of [a.scheduledAt, a.proposedAt]) {
        if (!at) continue;
        // Mọi giờ (kể cả quá khứ) nằm đúng bước 30 phút trong 07:00–21:00.
        const future = new Date(at.getTime() - 24 * 3600 * 1000 * 365);
        expect(isValidSlot(at, future)).toBe(true);
        if (a.label !== 'chờ (quá hạn)') expect(isValidSlot(at, now)).toBe(true);
      }
    }
  });

  it('có một lịch chờ trùng giờ với một lịch đã đồng ý ở phòng khác', () => {
    const list = buildDemoAppointments(NOWS[0]);
    const accepted = list.find((a) => a.status === 'accepted')!;
    const clash = list.filter(
      (a) =>
        a.status === 'pending' &&
        a.scheduledAt.getTime() === accepted.scheduledAt.getTime(),
    );
    expect(clash).toHaveLength(1);
    expect(clash[0].room).not.toBe(accepted.room);
  });

  it('lịch từ chối có lý do, lịch đang chờ/đồng ý không có', () => {
    const list = buildDemoAppointments(NOWS[0]);
    expect(list.find((a) => a.status === 'declined')?.declineReason).toBeTruthy();
    expect(list.find((a) => a.status === 'cancelled')?.cancelReason).toBeTruthy();
    expect(
      list.filter((a) => a.status === 'accepted').every((a) => !a.declineReason),
    ).toBe(true);
  });

  it('mỗi người thuê chỉ có một lịch đang mở cho một phòng (không vi phạm ràng buộc DB)', () => {
    const open = buildDemoAppointments(NOWS[0]).filter((a) =>
      OPEN_STATUSES.includes(a.status),
    );
    const keys = open.map((a) => `${a.tenant}:${a.room}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('nguoithue2 không có lịch hẹn nào', () => {
    expect(
      buildDemoAppointments(NOWS[0]).filter((a) => a.tenant === 'tenant2'),
    ).toHaveLength(0);
  });

  it('mọi lịch trỏ tới phòng mẫu của chủ trọ 1', () => {
    for (const a of buildDemoAppointments(NOWS[0])) {
      const room = DEMO_ROOMS.find((r) => r.key === a.room);
      expect(room?.owner).toBe('landlord1');
    }
  });
});

describe('dữ liệu mẫu cố định', () => {
  it('email duy nhất, mật khẩu đủ dài, tiêu đề phòng bắt đầu bằng [Mẫu]', () => {
    const emails = DEMO_USERS.map((u) => u.email);
    expect(new Set(emails).size).toBe(emails.length);
    expect(DEMO_PASSWORD.length).toBeGreaterThanOrEqual(8);
    expect(DEMO_ROOMS.every((r) => r.title.startsWith('[Mẫu] '))).toBe(true);
    expect(new Set(DEMO_ROOMS.map((r) => r.title)).size).toBe(DEMO_ROOMS.length);
  });
});
