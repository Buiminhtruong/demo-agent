import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import LandlordAppointmentsPage from './LandlordAppointmentsPage';
import { Providers, landlord, mockFetch, router, tenant } from '../test-utils';
import type { AppointmentStatus, LandlordAppointment, PublicUser } from '../api/types';

// 10:10 giờ VN, thứ 2 23/11/2026 (03:10 UTC)
const NOW = new Date('2026-11-23T03:10:00Z');

function appt(id: number, status: AppointmentStatus = 'pending', over: Partial<LandlordAppointment> = {}): LandlordAppointment {
  return {
    id,
    room: { id: 100 + id, title: `Phòng số ${id}`, coverUrl: `/uploads/${id}.jpg` },
    tenant: { fullName: `Người thuê ${id}`, phone: '0912345678' },
    scheduledAt: '2026-11-25T02:30:00.000Z', // Thứ 4 25/11/2026, 09:30 VN
    proposedAt: null,
    message: `Lời nhắn ${id}`,
    status,
    isOverdue: false,
    overlapsAccepted: false,
    ...over,
  };
}

const PENDING = 'GET /api/landlord/appointments?tab=pending';
const COUNT = 'GET /api/landlord/appointments/pending-count';

function setup(list: LandlordAppointment[] | { status: number; body: unknown }, extra: Parameters<typeof mockFetch>[0] = {}) {
  const fn = mockFetch({
    [PENDING]: Array.isArray(list) ? { status: 200, body: list } : list,
    [COUNT]: { status: 200, body: { count: 2 } },
    ...extra,
  });
  render(
    <Providers>
      <LandlordAppointmentsPage />
    </Providers>,
  );
  return fn;
}

const item = (title: string) => screen.getByRole('heading', { name: title }).closest('li') as HTMLElement;
const buttons = (li: HTMLElement) => within(li).queryAllByRole('button').map((b) => b.textContent);
const posts = (fn: ReturnType<typeof mockFetch>) =>
  fn.mock.calls.filter(([, i]) => i?.method === 'POST').map(([u, i]) => ({ url: u, body: i?.body ? JSON.parse(String(i.body)) : undefined }));
const gets = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([, i]) => !i?.method).map(([u]) => u);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LandlordAppointmentsPage', () => {
  it('đang tải rồi hiện mỗi lịch: ảnh, phòng, người thuê + số, giờ VN, lời nhắn', async () => {
    setup([appt(1)]);
    expect(screen.getByText('Đang tải...')).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    const li = item('Phòng số 1');
    expect(within(li).getByRole('img')).toHaveAttribute('src', '/uploads/1.jpg');
    expect(within(li).getByText(/Người thuê 1/)).toHaveTextContent('0912345678');
    expect(within(li).getByText(/Thứ 4 25\/11\/2026, 09:30/)).toBeInTheDocument();
    expect(within(li).getByText(/Lời nhắn 1/)).toBeInTheDocument();
    expect(within(li).getByText('Chờ chủ trọ')).toBeInTheDocument();
  });

  it('mặc định tab Chờ xử lý, gọi tab=pending; tên tab kèm số lịch chờ từ pending-count', async () => {
    const fn = setup([appt(1)]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(gets(fn)).toContain('/api/landlord/appointments?tab=pending');
    expect(await screen.findByRole('tab', { name: 'Chờ xử lý (2)' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Đã đồng ý' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: 'Đã đóng' })).toBeInTheDocument();
  });

  it('bấm từng tab gọi đúng tham số tab= và hiện danh sách của tab đó', async () => {
    const fn = setup([appt(1)], {
      'GET /api/landlord/appointments?tab=accepted': { status: 200, body: [appt(2, 'accepted')] },
      'GET /api/landlord/appointments?tab=closed': { status: 200, body: [appt(3, 'declined'), appt(4, 'cancelled')] },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });

    fireEvent.click(screen.getByRole('tab', { name: 'Đã đồng ý' }));
    await screen.findByRole('heading', { name: 'Phòng số 2' });
    expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument();
    expect(gets(fn)).toContain('/api/landlord/appointments?tab=accepted');
    expect(buttons(item('Phòng số 2'))).toEqual([]);

    fireEvent.click(screen.getByRole('tab', { name: 'Đã đóng' }));
    await screen.findByRole('heading', { name: 'Phòng số 3' });
    expect(gets(fn)).toContain('/api/landlord/appointments?tab=closed');
    expect(within(item('Phòng số 3')).getByText('Đã từ chối')).toBeInTheDocument();
    expect(within(item('Phòng số 4')).getByText('Đã huỷ')).toBeInTheDocument();
    expect(buttons(item('Phòng số 3'))).toEqual([]);
  });

  it('tab trống: hiện lời nhắn không có lịch', async () => {
    setup([]);
    expect(await screen.findByText('Chưa có lịch hẹn nào')).toBeInTheDocument();
  });

  it('lỗi tải danh sách: hiện thông báo lỗi', async () => {
    setup({ status: 500, body: { message: 'Lỗi máy chủ' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi máy chủ');
  });

  it('lịch chờ: có đủ 3 nút Đồng ý / Đề xuất giờ khác / Từ chối', async () => {
    setup([appt(1)]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(buttons(item('Phòng số 1'))).toEqual(['Đồng ý', 'Đề xuất giờ khác', 'Từ chối']);
  });

  it('lịch quá hạn: nhãn Quá hạn và chỉ còn nút Từ chối', async () => {
    setup([appt(1, 'pending', { isOverdue: true })]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    const li = item('Phòng số 1');
    expect(buttons(li)).toEqual(['Từ chối']);
    expect(within(li).getByText('Quá hạn')).toBeInTheDocument();
  });

  it('lịch đã đề xuất giờ khác (rescheduled): hiện giờ đề xuất, chờ người thuê, không có nút', async () => {
    setup([appt(1, 'rescheduled', { proposedAt: '2026-11-26T08:00:00.000Z' })]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    const li = item('Phòng số 1');
    expect(within(li).getByText('Chủ trọ đề xuất giờ khác')).toBeInTheDocument();
    expect(li).toHaveTextContent('Thứ 5 26/11/2026, 15:00');
    expect(buttons(li)).toEqual([]);
  });

  it('overlapsAccepted bật: hiện cảnh báo trùng giờ; tắt thì không', async () => {
    setup([appt(1, 'pending', { overlapsAccepted: true }), appt(2)]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(within(item('Phòng số 1')).getByText('⚠️ Trùng giờ với một lịch bạn đã đồng ý')).toBeInTheDocument();
    expect(within(item('Phòng số 2')).queryByText(/Trùng giờ/)).not.toBeInTheDocument();
  });

  it('Đồng ý: POST /accept, lịch rời tab, hiện thông báo thành công, tải lại số lịch chờ', async () => {
    let count = 2;
    const fn = setup([appt(1), appt(2)], {
      'POST /api/landlord/appointments/1/accept': () => {
        count = 1;
        return { status: 200, body: { appointment: appt(1, 'accepted'), overlapWarning: false } };
      },
      [COUNT]: () => ({ status: 200, body: { count } }),
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(within(item('Phòng số 1')).getByRole('button', { name: 'Đồng ý' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã đồng ý lịch hẹn');
    expect(screen.getByRole('status')).not.toHaveTextContent('trùng giờ');
    expect(posts(fn).map((p) => p.url)).toEqual(['/api/landlord/appointments/1/accept']);
    expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Phòng số 2' })).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Chờ xử lý (1)' })).toBeInTheDocument();
  });

  it('Đồng ý mà API báo overlapWarning: hiện thông báo nhắc trùng giờ', async () => {
    setup([appt(1, 'pending', { overlapsAccepted: true })], {
      'POST /api/landlord/appointments/1/accept': { status: 200, body: { appointment: appt(1, 'accepted', { overlapsAccepted: true }), overlapWarning: true } },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Lịch này trùng giờ với một lịch khác bạn đã đồng ý');
  });

  it('Từ chối không nhập lý do: mở ô lý do tuỳ chọn, xác nhận gửi body không có reason', async () => {
    const fn = setup([appt(1)], {
      'POST /api/landlord/appointments/1/decline': { status: 200, body: appt(1, 'declined') },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    expect(screen.getByLabelText('Lý do (không bắt buộc)')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã từ chối lịch hẹn');
    expect(posts(fn)).toEqual([{ url: '/api/landlord/appointments/1/decline', body: {} }]);
    expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument();
  });

  it('Từ chối có lý do: gửi reason đã cắt khoảng trắng', async () => {
    const fn = setup([appt(1)], {
      'POST /api/landlord/appointments/1/decline': { status: 200, body: appt(1, 'declined') },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    fireEvent.change(screen.getByLabelText('Lý do (không bắt buộc)'), { target: { value: '  Phòng đã có người cọc ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    await screen.findByRole('status');
    expect(posts(fn)).toEqual([{ url: '/api/landlord/appointments/1/decline', body: { reason: 'Phòng đã có người cọc' } }]);
  });

  it('lý do quá 200 ký tự: báo lỗi, không gọi API', async () => {
    const fn = setup([appt(1)]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    fireEvent.change(screen.getByLabelText('Lý do (không bắt buộc)'), { target: { value: 'a'.repeat(201) } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Lý do tối đa 200 ký tự');
    expect(posts(fn)).toEqual([]);
  });

  it('lịch quá hạn: Từ chối vẫn gửi được', async () => {
    const fn = setup([appt(1, 'pending', { isOverdue: true })], {
      'POST /api/landlord/appointments/1/decline': { status: 200, body: appt(1, 'declined') },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    await screen.findByRole('status');
    expect(posts(fn)).toHaveLength(1);
  });

  it('Đề xuất giờ khác: chọn ngày mai 15:00, gửi proposedAt ISO có +07:00', async () => {
    const fn = setup([appt(1)], {
      'POST /api/landlord/appointments/1/reschedule': { status: 200, body: appt(1, 'rescheduled', { proposedAt: '2026-11-24T08:00:00.000Z' }) },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Đề xuất giờ khác' }));
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-24' } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '15:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Đã gửi đề xuất giờ khác cho người thuê');
    expect(posts(fn)).toEqual([{ url: '/api/landlord/appointments/1/reschedule', body: { proposedAt: '2026-11-24T15:00:00+07:00' } }]);
  });

  it('Đề xuất giờ khác: hôm nay bỏ giờ đã qua (10:10 → từ 10:30); chưa chọn giờ thì báo lỗi, không gọi API', async () => {
    const fn = setup([appt(1)]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Đề xuất giờ khác' }));
    const times = screen.getAllByRole('option').map((o) => (o as HTMLOptionElement).value).filter(Boolean);
    expect(times[0]).toBe('10:30');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Vui lòng chọn giờ');
    expect(posts(fn)).toEqual([]);
  });

  it('thao tác lỗi (409 quá hạn): hiện thông báo của máy chủ, lịch giữ nguyên', async () => {
    setup([appt(1)], {
      'POST /api/landlord/appointments/1/accept': { status: 409, body: { message: 'Lịch hẹn đã quá hạn' } },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Lịch hẹn đã quá hạn');
    expect(screen.getByRole('heading', { name: 'Phòng số 1' })).toBeInTheDocument();
  });

  it('bấm Đồng ý hai lần liên tiếp chỉ gửi một request', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fn = mockFetch({
      [PENDING]: { status: 200, body: [appt(1)] },
      [COUNT]: { status: 200, body: { count: 1 } },
    });
    const base = fn.getMockImplementation()!;
    fn.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') {
        await gate;
        return new Response(JSON.stringify({ appointment: appt(1, 'accepted'), overlapWarning: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return base(url, init);
    });
    render(
      <Providers>
        <LandlordAppointmentsPage />
      </Providers>,
    );
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    const btn = screen.getByRole('button', { name: 'Đồng ý' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    release();
    await screen.findByRole('status');
    expect(posts(fn)).toHaveLength(1);
  });
});

describe('route /chu-tro/lich-hen', () => {
  function renderApp(user?: PublicUser) {
    localStorage.clear();
    const routes: Parameters<typeof mockFetch>[0] = {
      [PENDING]: { status: 200, body: [appt(1)] },
      [COUNT]: { status: 200, body: { count: 1 } },
    };
    if (user) {
      localStorage.setItem('token', 'tok');
      routes['GET /api/auth/me'] = { status: 200, body: user };
    }
    const fn = mockFetch(routes);
    render(
      <MemoryRouter initialEntries={['/chu-tro/lich-hen']} future={router.future}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
    return fn;
  }

  it('chủ trọ vào được trang', async () => {
    renderApp(landlord);
    expect(await screen.findByRole('heading', { level: 1, name: 'Lịch hẹn' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Phòng số 1' })).toBeInTheDocument();
  });

  it('khách bị chuyển sang trang đăng nhập, không gọi API lịch hẹn', async () => {
    const fn = renderApp();
    expect(await screen.findByRole('button', { name: /Đăng nhập/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument();
    expect(gets(fn).filter((u) => String(u).includes('/api/landlord'))).toEqual([]);
  });

  it('người thuê không có quyền, không gọi API lịch hẹn của chủ trọ', async () => {
    const fn = renderApp(tenant);
    expect(await screen.findByText('Bạn không có quyền truy cập trang này.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument());
    expect(gets(fn).filter((u) => String(u).includes('/api/landlord'))).toEqual([]);
  });
});
