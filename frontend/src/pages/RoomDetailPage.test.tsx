import { render, screen, fireEvent } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RoomDetailPage from './RoomDetailPage';
import LoginPage from './LoginPage';
import { Providers, admin, landlord, mockFetch, tenant } from '../test-utils';
import type { PublicUser } from '../api/types';
import { addDays, todayVn } from '../appointments';

function detail(over: Record<string, unknown> = {}) {
  return {
    id: 5,
    title: 'Phòng gác lửng gần chợ',
    description: 'Phòng sạch sẽ, có gác lửng.',
    price: 3200000,
    area: 25,
    provinceCode: '79',
    provinceName: 'Thành phố Hồ Chí Minh',
    districtCode: '760',
    districtName: 'Quận 1',
    address: '12 Lê Lợi',
    status: 'available',
    photos: [
      { id: 1, url: '/uploads/a.jpg' },
      { id: 2, url: '/uploads/b.jpg' },
      { id: 3, url: '/uploads/c.jpg' },
    ],
    createdAt: '2026-11-01T00:00:00Z',
    ownerName: 'Trần Bình',
    canBook: false,
    ...over,
  };
}

function setup(
  opts: { user?: PublicUser; room?: { status: number; body: unknown }; extra?: Parameters<typeof mockFetch>[0] } = {},
  path = '/phong/5',
) {
  localStorage.clear();
  const routes: Parameters<typeof mockFetch>[0] = {
    ...opts.extra,
    [`GET ${path.startsWith('/phong/') ? '/api/rooms/' + path.split('/')[2] : '/api/rooms/5'}`]: opts.room ?? { status: 200, body: detail() },
  };
  if (opts.user) {
    localStorage.setItem('token', 'tok');
    routes['GET /api/auth/me'] = { status: 200, body: opts.user };
  }
  const fn = mockFetch(routes);
  let loc = '';
  function Probe() {
    const l = useLocation();
    loc = l.pathname + l.search;
    return null;
  }
  render(
    <Providers initialEntries={[path]}>
      <Routes>
        <Route path="/phong/:id" element={<RoomDetailPage />} />
        <Route path="/dang-nhap" element={<LoginPage />} />
        <Route path="/" element={<p>Trang chủ</p>} />
      </Routes>
      <Probe />
    </Providers>,
  );
  return { fn, loc: () => loc };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('RoomDetailPage', () => {
  it('hiện giá, diện tích, mô tả, địa chỉ, chủ trọ và câu về số điện thoại', async () => {
    setup();
    expect(await screen.findByRole('heading', { level: 1, name: 'Phòng gác lửng gần chợ' })).toBeInTheDocument();
    expect(screen.getByText(/3\.200\.000 đ/)).toBeInTheDocument();
    expect(screen.getByText(/25 m²/)).toBeInTheDocument();
    expect(screen.getByText('Phòng sạch sẽ, có gác lửng.')).toBeInTheDocument();
    expect(screen.getByText(/12 Lê Lợi/)).toBeInTheDocument();
    expect(screen.getByText(/Quận 1, Thành phố Hồ Chí Minh/)).toBeInTheDocument();
    expect(screen.getByText(/Chủ trọ: Trần Bình/)).toBeInTheDocument();
    expect(screen.getByText(/Số điện thoại hiện sau khi chủ trọ đồng ý lịch hẹn/)).toBeInTheDocument();
    expect(screen.getByText('Còn trống')).toBeInTheDocument();
  });

  it('có 3 ảnh: ảnh lớn là ảnh đầu; bấm ảnh nhỏ thứ 2 thì ảnh lớn đổi theo', async () => {
    setup();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByAltText('Ảnh phòng')).toHaveAttribute('src', '/uploads/a.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2' }));
    expect(screen.getByAltText('Ảnh phòng')).toHaveAttribute('src', '/uploads/b.jpg');
    expect(screen.getByRole('button', { name: 'Xem ảnh 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Xem ảnh 1' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('khách xem phòng đã cho thuê: không có khung "Hẹn xem phòng" và không có nút đăng nhập', async () => {
    setup({ room: { status: 200, body: detail({ status: 'rented' }) } });
    await screen.findByText('Đã cho thuê');
    expect(screen.queryByRole('link', { name: 'Đăng nhập để hẹn xem' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hẹn xem phòng' })).not.toBeInTheDocument();
  });

  it('chỉ có 1 ảnh: không hiện dãy ảnh nhỏ', async () => {
    setup({ room: { status: 200, body: detail({ photos: [{ id: 1, url: '/uploads/a.jpg' }] }) } });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: /Xem ảnh/ })).not.toBeInTheDocument();
  });

  it('phòng không có ảnh: không vỡ trang, hiện "Chưa có ảnh"', async () => {
    setup({ room: { status: 200, body: detail({ photos: [] }) } });
    expect(await screen.findByText('Chưa có ảnh')).toBeInTheDocument();
    expect(screen.queryByAltText('Ảnh phòng')).not.toBeInTheDocument();
  });

  it('phòng đã cho thuê vẫn mở được, có nhãn "Đã cho thuê"', async () => {
    setup({ room: { status: 200, body: detail({ status: 'rented' }) } });
    expect(await screen.findByText('Đã cho thuê')).toBeInTheDocument();
    expect(screen.queryByText('Còn trống')).not.toBeInTheDocument();
  });

  it('404: hiện "Không tìm thấy phòng"', async () => {
    setup({ room: { status: 404, body: { message: 'Không tìm thấy phòng' } } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy phòng');
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('id không phải số (/phong/abc): API trả 404 thì hiện "Không tìm thấy phòng"', async () => {
    setup({ room: { status: 404, body: { message: 'Không tìm thấy phòng' } } }, '/phong/abc');
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy phòng');
  });

  it('lỗi máy chủ: hiện thông báo lỗi', async () => {
    setup({ room: { status: 500, body: { message: 'Lỗi máy chủ' } } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi máy chủ');
  });

  it('đang tải: hiện "Đang tải..."', async () => {
    setup();
    expect(screen.getByText('Đang tải...')).toBeInTheDocument();
    await screen.findByRole('heading', { level: 1 });
  });

  it('khách thấy nút "Đăng nhập để hẹn xem" trỏ tới /dang-nhap?next=/phong/5', async () => {
    setup();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByRole('heading', { name: 'Hẹn xem phòng' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đăng nhập để hẹn xem' })).toHaveAttribute('href', '/dang-nhap?next=/phong/5');
  });

  it('khách bấm nút: sang trang đăng nhập có next quay về đúng phòng', async () => {
    const { loc } = setup();
    fireEvent.click(await screen.findByRole('link', { name: 'Đăng nhập để hẹn xem' }));
    expect(await screen.findByRole('button', { name: /Đăng nhập/ })).toBeInTheDocument();
    expect(loc()).toBe('/dang-nhap?next=/phong/5');
  });

  it('người thuê được phép đặt (canBook): có khung hẹn xem, không có nút đăng nhập', async () => {
    setup({ user: tenant, room: { status: 200, body: detail({ canBook: true }) } });
    expect(await screen.findByTestId('booking-slot')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hẹn xem phòng' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đăng nhập để hẹn xem' })).not.toBeInTheDocument();
  });

  it('người thuê đặt được: form hiện số điện thoại của tài khoản, gửi xong thấy thông báo kèm link Lịch hẹn của tôi', async () => {
    const { fn } = setup({ user: tenant, room: { status: 200, body: detail({ canBook: true }) }, extra: { 'POST /api/appointments': { status: 201, body: { id: 1 } } } });
    expect(await screen.findByLabelText('Số điện thoại của bạn')).toHaveValue('0901234567');
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: addDays(todayVn(), 1) } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(await screen.findByText(/Đã gửi đề xuất, theo dõi ở/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Lịch hẹn của tôi' })).toHaveAttribute('href', '/lich-hen');
    const post = fn.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(String(post[1]?.body))).toMatchObject({ roomId: 5, contactPhone: '0901234567' });
    expect(JSON.parse(String(post[1]?.body)).scheduledAt).toMatch(/T09:30:00\+07:00$/);
  });

  it('người thuê không được đặt (canBook=false): không có form, không có nút đăng nhập', async () => {
    setup({ user: tenant, room: { status: 200, body: detail({ canBook: false }) } });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByTestId('booking-slot')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đăng nhập để hẹn xem' })).not.toBeInTheDocument();
  });

  it.each([
    ['chủ trọ', landlord],
    ['admin', admin],
  ])('%s: không hiện khung "Hẹn xem phòng"', async (_name, user) => {
    setup({ user, room: { status: 200, body: detail({ canBook: false }) } });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('heading', { name: 'Hẹn xem phòng' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đăng nhập để hẹn xem' })).not.toBeInTheDocument();
  });
});
