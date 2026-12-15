import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import MyAppointmentsPage from './MyAppointmentsPage';
import { Providers, landlord, mockFetch, router, tenant } from '../test-utils';
import type { AppointmentStatus, PublicUser, TenantAppointment } from '../api/types';

function appt(id: number, status: AppointmentStatus, over: Partial<TenantAppointment> = {}): TenantAppointment {
  return {
    id,
    room: { id: 100 + id, title: `Phòng số ${id}`, coverUrl: `/uploads/${id}.jpg` },
    scheduledAt: '2026-11-23T02:30:00.000Z', // Thứ 2 23/11/2026, 09:30 VN
    proposedAt: null,
    status,
    isOverdue: false,
    declineReason: null,
    cancelReason: null,
    landlord: { fullName: 'Cô Lan' },
    ...over,
  };
}

function setup(list: TenantAppointment[] | { status: number; body: unknown }, extra: Parameters<typeof mockFetch>[0] = {}) {
  const fn = mockFetch({
    'GET /api/my/appointments': Array.isArray(list) ? { status: 200, body: list } : list,
    ...extra,
  });
  render(
    <Providers>
      <MyAppointmentsPage />
    </Providers>,
  );
  return fn;
}

const item = (title: string) => screen.getByRole('heading', { name: title }).closest('li') as HTMLElement;
const posts = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([, i]) => i?.method === 'POST').map(([u]) => u);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('MyAppointmentsPage', () => {
  it('đang tải rồi hiện danh sách theo đúng thứ tự API trả về (mới nhất trước)', async () => {
    setup([appt(3, 'pending'), appt(2, 'accepted'), appt(1, 'declined')]);
    expect(screen.getByText('Đang tải...')).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Phòng số 3' });
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(['Phòng số 3', 'Phòng số 2', 'Phòng số 1']);
  });

  it('hiện nhãn trạng thái đúng và giờ hẹn theo giờ VN', async () => {
    setup([
      appt(1, 'pending'),
      appt(2, 'accepted', { landlord: { fullName: 'Cô Lan', phone: '0900000001' } }),
      appt(3, 'declined', { declineReason: 'Phòng đã có người cọc' }),
      appt(4, 'cancelled'),
      appt(5, 'rescheduled', { proposedAt: '2026-11-24T08:00:00.000Z' }),
      appt(6, 'pending', { isOverdue: true }),
    ]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(within(item('Phòng số 1')).getByText('Chờ chủ trọ')).toBeInTheDocument();
    expect(within(item('Phòng số 1')).getByText(/Thứ 2 23\/11\/2026, 09:30/)).toBeInTheDocument();
    expect(within(item('Phòng số 2')).getByText('Đã đồng ý')).toBeInTheDocument();
    expect(within(item('Phòng số 3')).getByText('Đã từ chối')).toBeInTheDocument();
    expect(within(item('Phòng số 4')).getByText('Đã huỷ')).toBeInTheDocument();
    expect(within(item('Phòng số 5')).getByText('Chủ trọ đề xuất giờ khác')).toBeInTheDocument();
    expect(within(item('Phòng số 6')).getByText('Quá hạn')).toBeInTheDocument();
    expect(within(item('Phòng số 6')).queryByText('Chờ chủ trọ')).not.toBeInTheDocument();
  });

  it('lịch rescheduled: hiện giờ chủ trọ đề xuất kèm giờ bạn hẹn', async () => {
    setup([appt(5, 'rescheduled', { proposedAt: '2026-11-24T08:00:00.000Z' })]);
    await screen.findByRole('heading', { name: 'Phòng số 5' });
    const li = item('Phòng số 5');
    expect(within(li).getByText(/Chủ trọ đề xuất:/)).toHaveTextContent('Thứ 3 24/11/2026, 15:00');
    expect(within(li).getByText(/Chủ trọ đề xuất:/)).toHaveTextContent('bạn hẹn Thứ 2 23/11/2026, 09:30');
  });

  it('lịch bị từ chối hiện lý do; lịch bị huỷ có lý do (vd phòng bị xoá) cũng hiện', async () => {
    setup([
      appt(1, 'declined', { declineReason: 'Phòng vừa có người đặt cọc' }),
      appt(2, 'cancelled', { cancelReason: 'Phòng không còn hiển thị' }),
      appt(3, 'cancelled'),
    ]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(within(item('Phòng số 1')).getByText('Lý do: Phòng vừa có người đặt cọc')).toBeInTheDocument();
    expect(within(item('Phòng số 2')).getByText('Lý do: Phòng không còn hiển thị')).toBeInTheDocument();
    expect(within(item('Phòng số 3')).queryByText(/Lý do/)).not.toBeInTheDocument();
  });

  it('số điện thoại chủ trọ chỉ hiện ở lịch đã đồng ý, dù API có trả kèm ở trạng thái khác', async () => {
    const landlordWithPhone = { fullName: 'Cô Lan', phone: '0900000001' };
    setup([
      appt(1, 'accepted', { landlord: landlordWithPhone }),
      appt(2, 'pending', { landlord: landlordWithPhone }),
      appt(3, 'declined', { landlord: landlordWithPhone }),
      appt(4, 'cancelled', { landlord: landlordWithPhone }),
      appt(5, 'rescheduled', { landlord: landlordWithPhone }),
    ]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(within(item('Phòng số 1')).getByText('📞 0900000001')).toBeInTheDocument();
    for (const n of [2, 3, 4, 5]) {
      expect(within(item(`Phòng số ${n}`)).queryByText(/📞/)).not.toBeInTheDocument();
      expect(within(item(`Phòng số ${n}`)).queryByText(/0900000001/)).not.toBeInTheDocument();
    }
  });

  it('nút theo trạng thái: pending/accepted có "Huỷ lịch"; rescheduled có "Đồng ý giờ mới" + "Từ chối"; declined/cancelled không có nút', async () => {
    setup([appt(1, 'pending'), appt(2, 'accepted'), appt(3, 'rescheduled'), appt(4, 'declined'), appt(5, 'cancelled')]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    const names = (n: number) => within(item(`Phòng số ${n}`)).queryAllByRole('button').map((b) => b.textContent);
    expect(names(1)).toEqual(['Huỷ lịch']);
    expect(names(2)).toEqual(['Huỷ lịch']);
    expect(names(3)).toEqual(['Đồng ý giờ mới', 'Từ chối']);
    expect(names(4)).toEqual([]);
    expect(names(5)).toEqual([]);
  });

  it('quá hạn: pending vẫn huỷ được; rescheduled quá hạn chỉ còn "Từ chối" (không đồng ý giờ mới được)', async () => {
    setup([appt(1, 'pending', { isOverdue: true }), appt(2, 'rescheduled', { isOverdue: true })]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(within(item('Phòng số 1')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Huỷ lịch']);
    expect(within(item('Phòng số 2')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Từ chối']);
  });

  it('huỷ lịch: hỏi xác nhận; bấm Không thì không gọi API', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fn = setup([appt(1, 'pending')]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(confirm).toHaveBeenCalledWith('Huỷ lịch hẹn này?');
    expect(posts(fn)).toEqual([]);
    expect(screen.getByText('Chờ chủ trọ')).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('huỷ lịch: xác nhận thì POST /cancel, lịch đổi thành "Đã huỷ" và hết nút', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fn = setup([appt(1, 'pending')], {
      'POST /api/appointments/1/cancel': { status: 200, body: appt(1, 'cancelled') },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(await screen.findByText('Đã huỷ')).toBeInTheDocument();
    expect(posts(fn)).toEqual(['/api/appointments/1/cancel']);
    expect(screen.queryByRole('button', { name: 'Huỷ lịch' })).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it('"Đồng ý giờ mới": POST /accept-reschedule, lịch thành "Đã đồng ý" với giờ mới và hiện số điện thoại API trả về', async () => {
    const fn = setup([appt(3, 'rescheduled', { proposedAt: '2026-11-24T08:00:00.000Z' })], {
      'POST /api/appointments/3/accept-reschedule': {
        status: 200,
        body: appt(3, 'accepted', { scheduledAt: '2026-11-24T08:00:00.000Z', landlord: { fullName: 'Cô Lan', phone: '0900000001' } }),
      },
    });
    await screen.findByRole('heading', { name: 'Phòng số 3' });
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý giờ mới' }));
    expect(await screen.findByText('Đã đồng ý')).toBeInTheDocument();
    expect(posts(fn)).toEqual(['/api/appointments/3/accept-reschedule']);
    expect(screen.getByText(/Thứ 3 24\/11\/2026, 15:00/)).toBeInTheDocument();
    expect(screen.getByText('📞 0900000001')).toBeInTheDocument();
  });

  it('"Từ chối" giờ mới: POST /decline-reschedule, lịch thành "Đã huỷ"', async () => {
    const fn = setup([appt(3, 'rescheduled', { proposedAt: '2026-11-24T08:00:00.000Z' })], {
      'POST /api/appointments/3/decline-reschedule': { status: 200, body: appt(3, 'cancelled') },
    });
    await screen.findByRole('heading', { name: 'Phòng số 3' });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    expect(await screen.findByText('Đã huỷ')).toBeInTheDocument();
    expect(posts(fn)).toEqual(['/api/appointments/3/decline-reschedule']);
  });

  it('thao tác lỗi (409 quá hạn): hiện thông báo, lịch giữ nguyên', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    setup([appt(1, 'accepted')], {
      'POST /api/appointments/1/cancel': { status: 409, body: { message: 'Lịch hẹn không còn ở trạng thái này' } },
    });
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Lịch hẹn không còn ở trạng thái này');
    expect(screen.getByText('Đã đồng ý')).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('chưa có lịch hẹn: hiện lời nhắn và link sang trang tìm phòng', async () => {
    setup([]);
    expect(await screen.findByText('Bạn chưa có lịch hẹn nào')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tìm phòng' })).toHaveAttribute('href', '/tim-phong');
  });

  it('lỗi tải danh sách: hiện thông báo lỗi', async () => {
    setup({ status: 500, body: { message: 'Lỗi máy chủ' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi máy chủ');
  });

  it('lịch không có ảnh bìa: không vỡ trang', async () => {
    setup([appt(1, 'pending', { room: { id: 101, title: 'Phòng số 1', coverUrl: null } })]);
    expect(await screen.findByText('Chưa có ảnh')).toBeInTheDocument();
  });

  it('tiêu đề phòng là link sang trang chi tiết phòng', async () => {
    setup([appt(1, 'pending')]);
    await screen.findByRole('heading', { name: 'Phòng số 1' });
    expect(screen.getByRole('link', { name: 'Phòng số 1' })).toHaveAttribute('href', '/phong/101');
  });
});

describe('route /lich-hen', () => {
  function renderApp(user?: PublicUser) {
    localStorage.clear();
    const routes: Parameters<typeof mockFetch>[0] = { 'GET /api/my/appointments': { status: 200, body: [appt(1, 'pending')] } };
    if (user) {
      localStorage.setItem('token', 'tok');
      routes['GET /api/auth/me'] = { status: 200, body: user };
    }
    mockFetch(routes);
    render(
      <MemoryRouter initialEntries={['/lich-hen']} future={router.future}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it('người thuê vào được trang', async () => {
    renderApp(tenant);
    expect(await screen.findByRole('heading', { level: 1, name: 'Lịch hẹn của tôi' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Phòng số 1' })).toBeInTheDocument();
  });

  it('khách bị chuyển sang trang đăng nhập', async () => {
    renderApp();
    expect(await screen.findByRole('button', { name: /Đăng nhập/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Lịch hẹn của tôi' })).not.toBeInTheDocument();
  });

  it('chủ trọ không có quyền', async () => {
    renderApp(landlord);
    expect(await screen.findByText('Bạn không có quyền truy cập trang này.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Phòng số 1' })).not.toBeInTheDocument();
  });
});
