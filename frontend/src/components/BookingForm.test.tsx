import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BookingForm from './BookingForm';
import { Providers, mockFetch } from '../test-utils';

// 10:10 giờ VN, thứ 2 23/11/2026 (03:10 UTC)
const NOW = new Date('2026-11-23T03:10:00Z');

function setup(routes: Parameters<typeof mockFetch>[0] = {}, phone = '0901234567') {
  const fn = mockFetch(routes);
  render(
    <Providers>
      <BookingForm roomId={5} defaultPhone={phone} />
    </Providers>,
  );
  return fn;
}

const options = () => screen.getAllByRole('option').map((o) => (o as HTMLOptionElement).value).filter(Boolean);
const lastPost = (fn: ReturnType<typeof mockFetch>) => {
  const call = fn.mock.calls.find(([, init]) => init?.method === 'POST');
  return call ? { url: call[0], body: JSON.parse(String(call[1]?.body)) } : null;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BookingForm', () => {
  it('mặc định chọn hôm nay (theo giờ VN), chỉ chọn được từ hôm nay đến 60 ngày sau', () => {
    setup();
    const date = screen.getByLabelText('Ngày');
    expect(date).toHaveValue('2026-11-23');
    expect(date).toHaveAttribute('min', '2026-11-23');
    expect(date).toHaveAttribute('max', '2027-01-22');
  });

  it('hôm nay (10:10): danh sách giờ bỏ các giờ đã qua, bắt đầu từ 10:30', () => {
    setup();
    const list = options();
    expect(list[0]).toBe('10:30');
    expect(list).not.toContain('10:00');
    expect(list).not.toContain('07:00');
    expect(list[list.length - 1]).toBe('21:00');
  });

  it('chọn ngày mai: đủ 07:00 … 21:00 cách 30 phút (29 giờ), không có 06:30, 21:30, 09:15', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-24' } });
    const list = options();
    expect(list).toHaveLength(29);
    expect(list[0]).toBe('07:00');
    expect(list[1]).toBe('07:30');
    expect(list).not.toContain('06:30');
    expect(list).not.toContain('21:30');
    expect(list).not.toContain('09:15');
  });

  it('đổi sang ngày khác thì giờ đã chọn mà không còn hợp lệ bị bỏ chọn', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-24' } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '08:00' } });
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-23' } });
    expect(screen.getByLabelText('Giờ')).toHaveValue('');
  });

  it('số điện thoại điền sẵn từ tài khoản', () => {
    setup();
    expect(screen.getByLabelText('Số điện thoại của bạn')).toHaveValue('0901234567');
  });

  it('gửi: POST đúng nội dung, giờ có +07:00; xong hiện thông báo kèm link tới Lịch hẹn của tôi', async () => {
    const fn = setup({ 'POST /api/appointments': { status: 201, body: { id: 9 } } });
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2026-11-24' } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:30' } });
    fireEvent.change(screen.getByLabelText('Lời nhắn cho chủ trọ'), { target: { value: '  Mình muốn xem buổi sáng  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));

    expect(await screen.findByText(/Đã gửi đề xuất, theo dõi ở/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Lịch hẹn của tôi' })).toHaveAttribute('href', '/lich-hen');
    expect(lastPost(fn)).toEqual({
      url: '/api/appointments',
      body: {
        roomId: 5,
        scheduledAt: '2026-11-24T09:30:00+07:00',
        contactPhone: '0901234567',
        message: 'Mình muốn xem buổi sáng',
      },
    });
    expect(screen.queryByRole('button', { name: 'Gửi đề xuất lịch' })).not.toBeInTheDocument();
  });

  it('ISO gửi đi đúng cả khi giờ máy lệch ngày so với VN (3h sáng VN = 20h UTC hôm trước)', async () => {
    vi.setSystemTime(new Date('2026-11-22T20:00:00Z'));
    const fn = setup({ 'POST /api/appointments': { status: 201, body: { id: 9 } } });
    // Hôm nay ở VN đã là 23/11
    expect(screen.getByLabelText('Ngày')).toHaveValue('2026-11-23');
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    await screen.findByText(/Đã gửi đề xuất/);
    const sent = lastPost(fn)!.body.scheduledAt as string;
    expect(sent).toBe('2026-11-23T07:00:00+07:00');
    expect(new Date(sent).toISOString()).toBe('2026-11-23T00:00:00.000Z');
  });

  it('409: hiện "Bạn đã có lịch hẹn đang mở với phòng này", form vẫn còn', async () => {
    setup({ 'POST /api/appointments': { status: 409, body: { message: 'Conflict' } } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bạn đã có lịch hẹn đang mở với phòng này');
    expect(screen.getByRole('button', { name: 'Gửi đề xuất lịch' })).toBeEnabled();
  });

  it('lỗi khác của máy chủ: hiện đúng thông báo máy chủ trả về', async () => {
    setup({ 'POST /api/appointments': { status: 400, body: { message: 'Phòng này hiện không nhận lịch hẹn' } } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Phòng này hiện không nhận lịch hẹn');
  });

  it('để trống số điện thoại: không gửi, hiện "Vui lòng nhập số điện thoại"', () => {
    const fn = setup();
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '11:00' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại của bạn'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng nhập số điện thoại');
    expect(lastPost(fn)).toBeNull();
  });

  it.each(['abc', '12345678', '123456789012'])('số điện thoại "%s" sai định dạng: không gửi', (phone) => {
    const fn = setup();
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '11:00' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại của bạn'), { target: { value: phone } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Số điện thoại phải gồm 9–11 chữ số');
    expect(lastPost(fn)).toBeNull();
  });

  it('chưa chọn giờ: không gửi, hiện "Vui lòng chọn giờ hẹn"', () => {
    const fn = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng chọn giờ hẹn');
    expect(lastPost(fn)).toBeNull();
  });

  it('xoá trắng ô ngày: không gửi, hiện "Vui lòng chọn ngày"', () => {
    const fn = setup();
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng chọn ngày');
    expect(lastPost(fn)).toBeNull();
  });

  it('ngày ngoài khoảng (quá 60 ngày): không gửi', () => {
    const fn = setup();
    fireEvent.change(screen.getByLabelText('Ngày'), { target: { value: '2027-01-23' } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '09:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề xuất lịch' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Chỉ hẹn được từ hôm nay đến 60 ngày sau');
    expect(lastPost(fn)).toBeNull();
  });

  it('bấm gửi 2 lần liên tiếp: chỉ gửi 1 yêu cầu', async () => {
    const fn = setup({ 'POST /api/appointments': { status: 201, body: { id: 9 } } });
    fireEvent.change(screen.getByLabelText('Giờ'), { target: { value: '11:00' } });
    const btn = screen.getByRole('button', { name: 'Gửi đề xuất lịch' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await screen.findByText(/Đã gửi đề xuất/);
    await waitFor(() => expect(fn.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(1));
  });
});
