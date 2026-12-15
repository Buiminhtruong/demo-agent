import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Link } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Header from './Header';
import { notifyPendingChanged } from '../pendingCount';
import { Providers, mockFetch, tenant, landlord, admin } from '../test-utils';
import type { PublicUser } from '../api/types';

async function renderAs(user: PublicUser | null) {
  if (user) {
    localStorage.setItem('token', 'tok');
    mockFetch({ 'GET /api/auth/me': { status: 200, body: user } });
  } else {
    mockFetch({});
  }
  render(
    <Providers>
      <Header />
    </Providers>,
  );
  if (user) await screen.findByText(user.fullName);
}

const link = (name: string | RegExp) => screen.queryByRole('link', { name });

describe('Header', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('khách: Tìm phòng, Đăng nhập, Đăng ký', async () => {
    await renderAs(null);
    expect(link('Tìm phòng')).toHaveAttribute('href', '/tim-phong');
    expect(link('Đăng nhập')).toHaveAttribute('href', '/dang-nhap');
    expect(link('Đăng ký')).toHaveAttribute('href', '/dang-ky');
    expect(link('Lịch hẹn của tôi')).toBeNull();
  });

  it('tenant: Tìm phòng, Lịch hẹn của tôi, tên', async () => {
    await renderAs(tenant);
    expect(link('Tìm phòng')).toBeInTheDocument();
    expect(link('Lịch hẹn của tôi')).toHaveAttribute('href', '/lich-hen');
    expect(link('Đăng nhập')).toBeNull();
    expect(link('Phòng của tôi')).toBeNull();
  });

  it('landlord: Phòng của tôi, Lịch hẹn', async () => {
    await renderAs(landlord);
    expect(link('Phòng của tôi')).toHaveAttribute('href', '/chu-tro/phong');
    expect(link('Lịch hẹn')).toHaveAttribute('href', '/chu-tro/lich-hen');
    expect(link('Tìm phòng')).toBeNull();
  });

  it('admin: Quản lý tin, Quản lý tài khoản', async () => {
    await renderAs(admin);
    expect(link('Quản lý tin')).toHaveAttribute('href', '/admin/phong');
    expect(link('Quản lý tài khoản')).toHaveAttribute('href', '/admin/tai-khoan');
    expect(link('Tìm phòng')).toBeNull();
  });

  it('mọi vai (khách, tenant, landlord, admin) đều thấy link Khách sạn', async () => {
    for (const user of [null, tenant, landlord, admin]) {
      localStorage.clear();
      await renderAs(user);
      expect(link('Khách sạn')).toHaveAttribute('href', '/khach-san');
      cleanup();
    }
  });

  describe('số lịch hẹn chờ xử lý của chủ trọ', () => {
    const COUNT = 'GET /api/landlord/appointments/pending-count';
    const badge = () => screen.queryByLabelText(/lịch hẹn đang chờ/);

    function renderLandlord(count: () => number) {
      localStorage.setItem('token', 'tok');
      const fn = mockFetch({
        'GET /api/auth/me': { status: 200, body: landlord },
        [COUNT]: () => ({ status: 200, body: { count: count() } }),
      });
      render(
        <Providers>
          <Header />
          <Link to="/trang-khac">sang trang khác</Link>
        </Providers>,
      );
      return fn;
    }
    const countCalls = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.filter(([u]) => u === '/api/landlord/appointments/pending-count').length;

    it('chủ trọ: hiện số lịch chờ cạnh "Lịch hẹn", link vẫn trỏ đúng', async () => {
      renderLandlord(() => 3);
      expect(await screen.findByLabelText('3 lịch hẹn đang chờ')).toHaveTextContent('3');
      expect(link(/^Lịch hẹn/)).toHaveAttribute('href', '/chu-tro/lich-hen');
    });

    it('chủ trọ: số = 0 thì không hiện badge', async () => {
      const fn = renderLandlord(() => 0);
      await waitFor(() => expect(countCalls(fn)).toBe(1));
      await screen.findByText(landlord.fullName);
      expect(badge()).toBeNull();
    });

    it('chủ trọ: lỗi tải số lịch chờ thì không hiện badge và menu vẫn dùng được', async () => {
      localStorage.setItem('token', 'tok');
      mockFetch({
        'GET /api/auth/me': { status: 200, body: landlord },
        [COUNT]: { status: 500, body: { message: 'lỗi' } },
      });
      render(
        <Providers>
          <Header />
        </Providers>,
      );
      expect(await screen.findByText(landlord.fullName)).toBeInTheDocument();
      expect(badge()).toBeNull();
      expect(link('Lịch hẹn')).toHaveAttribute('href', '/chu-tro/lich-hen');
    });

    it('tải lại số khi đổi trang', async () => {
      let n = 2;
      const fn = renderLandlord(() => n);
      expect(await screen.findByLabelText('2 lịch hẹn đang chờ')).toBeInTheDocument();
      n = 5;
      fireEvent.click(screen.getByRole('link', { name: 'sang trang khác' }));
      expect(await screen.findByLabelText('5 lịch hẹn đang chờ')).toBeInTheDocument();
      expect(countCalls(fn)).toBe(2);
    });

    it('tải lại số khi trang Lịch hẹn báo đã xử lý xong một lịch', async () => {
      let n = 2;
      renderLandlord(() => n);
      expect(await screen.findByLabelText('2 lịch hẹn đang chờ')).toBeInTheDocument();
      n = 1;
      notifyPendingChanged();
      expect(await screen.findByLabelText('1 lịch hẹn đang chờ')).toBeInTheDocument();
    });

    it('khách, người thuê, admin: không gọi pending-count và không có badge', async () => {
      for (const user of [null, tenant, admin]) {
        localStorage.clear();
        await renderAs(user);
        expect(badge()).toBeNull();
        expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map(([u]) => u)).not.toContain('/api/landlord/appointments/pending-count');
        cleanup();
      }
    });
  });

  it('menu người dùng có Đổi mật khẩu và Đăng xuất; đăng xuất xoá token', async () => {
    await renderAs(tenant);
    fireEvent.click(screen.getByRole('button', { name: /Nguyễn An/ }));
    expect(screen.getByRole('link', { name: 'Đổi mật khẩu' })).toHaveAttribute('href', '/doi-mat-khau');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(localStorage.getItem('token')).toBeNull();
    expect(await screen.findByRole('link', { name: 'Đăng nhập' })).toBeInTheDocument();
  });
});
