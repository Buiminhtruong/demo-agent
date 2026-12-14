import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HotelPage from './HotelPage';
import { Providers, mockFetch } from '../test-utils';
import { HOTEL } from '../hotel';

function renderPage() {
  render(
    <Providers initialEntries={['/khach-san']}>
      <HotelPage />
    </Providers>,
  );
}

describe('HotelPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    mockFetch({});
  });

  it('hiện tên khách sạn là tiêu đề chính và câu giới thiệu ngắn', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: HOTEL.name })).toBeInTheDocument();
    expect(screen.getByText(HOTEL.tagline)).toBeInTheDocument();
  });

  it('có đủ các phần: Giới thiệu, Tiện nghi, Loại phòng & giá, Hình ảnh, Liên hệ', () => {
    renderPage();
    for (const name of ['Giới thiệu', 'Tiện nghi', 'Loại phòng & giá', 'Hình ảnh', 'Liên hệ']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
  });

  it('nút "Gọi đặt phòng" gọi đúng số điện thoại (ở đầu trang và phần Liên hệ)', () => {
    renderPage();
    const calls = screen.getAllByRole('link', { name: /Gọi đặt phòng/ });
    expect(calls).toHaveLength(2);
    for (const a of calls) expect(a).toHaveAttribute('href', 'tel:0900000000');
  });

  it('nút "Xem phòng & giá" nhảy tới phần loại phòng', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Xem phòng & giá' })).toHaveAttribute('href', '#loai-phong');
    expect(document.getElementById('loai-phong')).not.toBeNull();
  });

  it('liệt kê mọi tiện nghi', () => {
    renderPage();
    const list = screen.getByRole('list', { name: 'Tiện nghi' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(HOTEL.amenities.length);
    expect(within(list).getByText('Wi-Fi miễn phí')).toBeInTheDocument();
  });

  it('mỗi loại phòng có tên, thông tin và giá theo đêm có dấu chấm', () => {
    renderPage();
    const list = screen.getByRole('list', { name: 'Loại phòng' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(HOTEL.rooms.length);
    expect(within(items[0]).getByText('Phòng Tiêu chuẩn')).toBeInTheDocument();
    expect(within(items[0]).getByText('20 m² · 1 giường đôi · 2 khách')).toBeInTheDocument();
    expect(within(items[0]).getByText('650.000 đ/đêm')).toBeInTheDocument();
    expect(within(items[2]).getByText('1.400.000 đ/đêm')).toBeInTheDocument();
  });

  it('phần Liên hệ có địa chỉ, số điện thoại và email (email là link mailto)', () => {
    renderPage();
    expect(screen.getByText(HOTEL.address)).toBeInTheDocument();
    expect(screen.getByText(HOTEL.phone)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: HOTEL.email })).toHaveAttribute('href', `mailto:${HOTEL.email}`);
  });

  it('không gọi API nào (trang tĩnh)', () => {
    const fetchFn = mockFetch({});
    renderPage();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
