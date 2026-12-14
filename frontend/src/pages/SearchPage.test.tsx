import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SearchPage from './SearchPage';
import { Providers } from '../test-utils';

type Card = { id: number; title: string; price: number; area: number; districtName: string; provinceName: string; coverUrl: string | null };

function card(over: Partial<Card> = {}): Card {
  return {
    id: 1,
    title: 'Phòng gác lửng',
    price: 3000000,
    area: 25,
    districtName: 'Quận 1',
    provinceName: 'Thành phố Hồ Chí Minh',
    coverUrl: '/uploads/a.jpg',
    ...over,
  };
}

const provinces = [
  { code: '79', name: 'Thành phố Hồ Chí Minh' },
  { code: '01', name: 'Hà Nội' },
];
const districts79 = [
  { code: '760', name: 'Quận 1', provinceCode: '79' },
  { code: '761', name: 'Quận 3', provinceCode: '79' },
];
const districts01 = [{ code: '001', name: 'Ba Đình', provinceCode: '01' }];

type RoomsReply = { status: number; body: unknown };

/** Giả lập fetch theo đường dẫn; `rooms` nhận query đã phân tích của /api/rooms. */
function setup(rooms: (q: URLSearchParams) => RoomsReply, path = '/') {
  const fn = vi.fn(async (url: string) => {
    const u = new URL(url, 'http://localhost');
    let reply: RoomsReply = { status: 404, body: { message: 'Not Found' } };
    if (u.pathname === '/api/rooms') reply = rooms(u.searchParams);
    else if (u.pathname === '/api/locations/provinces') reply = { status: 200, body: provinces };
    else if (u.pathname === '/api/locations/provinces/79/districts') reply = { status: 200, body: districts79 };
    else if (u.pathname === '/api/locations/provinces/01/districts') reply = { status: 200, body: districts01 };
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  let search = '';
  function Probe() {
    const loc = useLocation();
    search = loc.pathname + loc.search;
    return null;
  }
  render(
    <Providers initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<SearchPage />} />
        <Route path="/tim-phong" element={<SearchPage />} />
        <Route path="/phong/:id" element={<p>Trang chi tiết</p>} />
      </Routes>
      <Probe />
    </Providers>,
  );
  const roomCalls = () =>
    fn.mock.calls.map((c) => new URL(c[0] as string, 'http://localhost')).filter((u) => u.pathname === '/api/rooms');
  return { fn, roomCalls, url: () => search };
}

const last = <T,>(list: T[]): T => list[list.length - 1];
const ok = (items: Card[], total = items.length, page = 1): RoomsReply => ({ status: 200, body: { items, total, page, pageSize: 12 } });

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('SearchPage', () => {
  it('khách mở trang chủ: hiện thẻ phòng có ảnh, tiêu đề, giá, diện tích, quận, tỉnh', async () => {
    setup(() => ok([card(), card({ id: 2, title: 'Phòng ban công', price: 1500000, coverUrl: null })]));
    const first = (await screen.findByText('Phòng gác lửng')).closest('li')!;
    expect(within(first).getByText(/3\.000\.000 đ/)).toBeInTheDocument();
    expect(within(first).getByText(/25 m²/)).toBeInTheDocument();
    expect(within(first).getByText(/Quận 1, Thành phố Hồ Chí Minh/)).toBeInTheDocument();
    expect(first.querySelector('img')).toHaveAttribute('src', '/uploads/a.jpg');
    const second = screen.getByText('Phòng ban công').closest('li')!;
    expect(within(second).getByText(/1\.500\.000 đ/)).toBeInTheDocument();
    expect(second.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: /Phòng gác lửng/ })).toHaveAttribute('href', '/phong/1');
  });

  it('hiện "Đang tải" trong lúc chờ API', async () => {
    setup(() => ok([card()]));
    expect(screen.getByText('Đang tải...')).toBeInTheDocument();
    await screen.findByText('Phòng gác lửng');
    expect(screen.queryByText('Đang tải...')).not.toBeInTheDocument();
  });

  it('không có kết quả: "Chưa có phòng phù hợp"', async () => {
    setup(() => ok([], 0));
    expect(await screen.findByText('Chưa có phòng phù hợp')).toBeInTheDocument();
  });

  it('API lỗi: hiện thông báo lỗi, không sập', async () => {
    setup(() => ({ status: 400, body: { message: 'Giá không hợp lệ' } }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Giá không hợp lệ');
  });

  it('gõ từ khoá rồi bấm Tìm: URL có q và gọi API với q', async () => {
    const { roomCalls, url } = setup(() => ok([card()]));
    await screen.findByText('Phòng gác lửng');
    fireEvent.change(screen.getByLabelText('Từ khoá'), { target: { value: 'GÁC LỬNG' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tìm' }));
    await waitFor(() => expect(last(roomCalls()).searchParams.get('q')).toBe('GÁC LỬNG'));
    expect(new URLSearchParams(url().split('?')[1]).get('q')).toBe('GÁC LỬNG');
  });

  it('nhấn Enter trong ô từ khoá cũng tìm; từ khoá không khớp hiện "Chưa có phòng phù hợp"', async () => {
    const { roomCalls } = setup((q) => (q.get('q') ? ok([], 0) : ok([card()])));
    await screen.findByText('Phòng gác lửng');
    const input = screen.getByLabelText('Từ khoá');
    fireEvent.change(input, { target: { value: 'khongcophongnao' } });
    fireEvent.submit(input.closest('form')!);
    expect(await screen.findByText('Chưa có phòng phù hợp')).toBeInTheDocument();
    expect(last(roomCalls()).searchParams.get('q')).toBe('khongcophongnao');
  });

  it('chọn tỉnh nạp quận; chọn quận và giá "2–4 triệu" gọi API đúng tham số', async () => {
    const { roomCalls, url } = setup(() => ok([card()]));
    await screen.findByText('Phòng gác lửng');
    fireEvent.change(screen.getByLabelText('Tỉnh/Thành phố'), { target: { value: '79' } });
    expect(await screen.findByRole('option', { name: 'Quận 3' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quận/Huyện'), { target: { value: '761' } });
    fireEvent.change(screen.getByLabelText('Giá'), { target: { value: '2-4' } });
    await waitFor(() => {
      const p = last(roomCalls()).searchParams;
      expect(p.get('provinceCode')).toBe('79');
      expect(p.get('districtCode')).toBe('761');
      expect(p.get('priceMin')).toBe('2000000');
      expect(p.get('priceMax')).toBe('4000000');
    });
    expect(url()).toContain('tinh=79');
    expect(url()).toContain('quan=761');
    expect(url()).toContain('gia=2-4');
  });

  it('đổi tỉnh thì bỏ quận đã chọn và nạp quận của tỉnh mới', async () => {
    const { roomCalls } = setup(() => ok([card()]), '/tim-phong?tinh=79&quan=761');
    await screen.findByText('Phòng gác lửng');
    await screen.findByRole('option', { name: 'Quận 3' });
    expect(screen.getByLabelText('Quận/Huyện')).toHaveValue('761');
    fireEvent.change(screen.getByLabelText('Tỉnh/Thành phố'), { target: { value: '01' } });
    expect(await screen.findByRole('option', { name: 'Ba Đình' })).toBeInTheDocument();
    expect(screen.getByLabelText('Quận/Huyện')).toHaveValue('');
    await waitFor(() => {
      const p = last(roomCalls()).searchParams;
      expect(p.get('provinceCode')).toBe('01');
      expect(p.has('districtCode')).toBe(false);
    });
  });

  it('chọn diện tích "Dưới 15" và "Trên 50" gửi areaMax/areaMin', async () => {
    const { roomCalls } = setup(() => ok([card()]));
    await screen.findByText('Phòng gác lửng');
    fireEvent.change(screen.getByLabelText('Diện tích'), { target: { value: 'lt15' } });
    await waitFor(() => expect(last(roomCalls()).searchParams.get('areaMax')).toBe('14'));
    expect(last(roomCalls()).searchParams.has('areaMin')).toBe(false);
    fireEvent.change(screen.getByLabelText('Diện tích'), { target: { value: 'gt50' } });
    await waitFor(() => expect(last(roomCalls()).searchParams.get('areaMin')).toBe('51'));
    expect(last(roomCalls()).searchParams.has('areaMax')).toBe(false);
  });

  it('chọn sắp xếp "Giá tăng dần" gửi sort=price_asc; "Mới nhất" không gửi tham số thừa vào URL', async () => {
    const { roomCalls, url } = setup(() => ok([card()]));
    await screen.findByText('Phòng gác lửng');
    fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'price_asc' } });
    await waitFor(() => expect(last(roomCalls()).searchParams.get('sort')).toBe('price_asc'));
    fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'price_desc' } });
    await waitFor(() => expect(last(roomCalls()).searchParams.get('sort')).toBe('price_desc'));
    fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'newest' } });
    await waitFor(() => expect(url()).not.toContain('sort='));
  });

  it('URL có sẵn tham số: bộ lọc hiện đúng và API được gọi đúng', async () => {
    const { roomCalls } = setup(() => ok([card()]), '/tim-phong?tinh=79&quan=761&gia=2-4&dt=15-30&q=g%C3%A1c&sort=price_asc&page=2');
    await screen.findByText('Phòng gác lửng');
    await screen.findByRole('option', { name: 'Quận 3' });
    expect(screen.getByLabelText('Tỉnh/Thành phố')).toHaveValue('79');
    expect(screen.getByLabelText('Quận/Huyện')).toHaveValue('761');
    expect(screen.getByLabelText('Giá')).toHaveValue('2-4');
    expect(screen.getByLabelText('Diện tích')).toHaveValue('15-30');
    expect(screen.getByLabelText('Từ khoá')).toHaveValue('gác');
    expect(screen.getByLabelText('Sắp xếp')).toHaveValue('price_asc');
    const p = roomCalls()[0].searchParams;
    expect(Object.fromEntries(p.entries())).toEqual({
      provinceCode: '79',
      districtCode: '761',
      priceMin: '2000000',
      priceMax: '4000000',
      areaMin: '15',
      areaMax: '30',
      q: 'gác',
      sort: 'price_asc',
      page: '2',
    });
  });

  it('tham số lạ trong URL bị bỏ qua, không làm hỏng trang', async () => {
    const { roomCalls } = setup(() => ok([card()]), '/?gia=abc&sort=xyz&page=-3');
    await screen.findByText('Phòng gác lửng');
    expect(Object.fromEntries(roomCalls()[0].searchParams.entries())).toEqual({});
  });

  it.each(['99999999999', '2.5', '1e3'])('số trang %s trên URL (quá 9 chữ số / số lẻ) coi như trang 1', async (bad) => {
    const { roomCalls } = setup(() => ok([card()]), `/?page=${bad}`);
    await screen.findByText('Phòng gác lửng');
    expect(roomCalls()[0].searchParams.get('page')).toBeNull();
  });

  it('phân trang: 14 phòng → trang 1/2, bấm Sau sang trang 2, nút Trước tắt ở trang đầu', async () => {
    const { roomCalls, url } = setup((q) => {
      const page = Number(q.get('page') ?? 1);
      return ok(page === 1 ? [card({ id: 1 })] : [card({ id: 13, title: 'Phòng thứ 13' })], 14, page);
    });
    await screen.findByText('Phòng gác lửng');
    expect(screen.getByText('Trang 1/2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trước' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    expect(await screen.findByText('Phòng thứ 13')).toBeInTheDocument();
    expect(last(roomCalls()).searchParams.get('page')).toBe('2');
    expect(url()).toContain('page=2');
    expect(screen.getByText('Trang 2/2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sau' })).toBeDisabled();
  });

  it('chỉ 1 trang thì không hiện phân trang; đổi bộ lọc quay về trang 1', async () => {
    const { roomCalls } = setup(() => ok([card()], 30), '/?page=2');
    await screen.findByText('Phòng gác lửng');
    fireEvent.change(screen.getByLabelText('Giá'), { target: { value: 'gt6' } });
    await waitFor(() => expect(last(roomCalls()).searchParams.has('page')).toBe(false));
    expect(last(roomCalls()).searchParams.get('priceMin')).toBe('6000001');
  });

  it('trang vượt quá trang cuối (total > 0, không có phòng): không báo "Chưa có phòng phù hợp", có nút về trang 1 giữ bộ lọc', async () => {
    const { roomCalls, url } = setup((q) => (q.get('page') ? ok([], 14, 9) : ok([card()], 14)), '/?gia=2-4&page=9');
    const back = await screen.findByRole('button', { name: 'Về trang 1' });
    expect(screen.queryByText('Chưa có phòng phù hợp')).not.toBeInTheDocument();
    fireEvent.click(back);
    expect(await screen.findByText('Phòng gác lửng')).toBeInTheDocument();
    expect(last(roomCalls()).searchParams.has('page')).toBe(false);
    expect(last(roomCalls()).searchParams.get('priceMin')).toBe('2000000');
    expect(url()).not.toContain('page=');
    expect(url()).toContain('gia=2-4');
  });

  it('ô từ khoá giới hạn 100 ký tự', async () => {
    setup(() => ok([card()]));
    await screen.findByText('Phòng gác lửng');
    expect(screen.getByLabelText('Từ khoá')).toHaveAttribute('maxlength', '100');
  });

  it('một trang kết quả: không hiện nút phân trang', async () => {
    setup(() => ok([card()], 1));
    await screen.findByText('Phòng gác lửng');
    expect(screen.queryByRole('button', { name: 'Sau' })).not.toBeInTheDocument();
  });
});
