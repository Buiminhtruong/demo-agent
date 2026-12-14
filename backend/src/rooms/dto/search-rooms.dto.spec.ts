import { BadRequestException } from '@nestjs/common';
import { escapeLike, parseSearchQuery } from './search-rooms.dto';

function errorOf(raw: Record<string, unknown>): string | undefined {
  try {
    parseSearchQuery(raw);
    return undefined;
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).message;
  }
}

describe('parseSearchQuery', () => {
  it('không tham số → mặc định newest, trang 1', () => {
    expect(parseSearchQuery({})).toEqual({ sort: 'newest', page: 1 });
  });

  it('tham số rỗng (hoặc chỉ khoảng trắng) bị bỏ qua', () => {
    expect(
      parseSearchQuery({
        provinceCode: '',
        districtCode: '',
        priceMin: '',
        priceMax: ' ',
        areaMin: '',
        areaMax: '',
        q: '   ',
        sort: '',
        page: '',
      }),
    ).toEqual({ sort: 'newest', page: 1 });
  });

  it('đọc đủ tham số hợp lệ', () => {
    expect(
      parseSearchQuery({
        provinceCode: '79',
        districtCode: '765',
        priceMin: '0',
        priceMax: '5000000',
        areaMin: '10',
        areaMax: '10',
        q: '  gác lửng ',
        sort: 'price_desc',
        page: '3',
      }),
    ).toEqual({
      provinceCode: '79',
      districtCode: '765',
      priceMin: 0,
      priceMax: 5000000,
      areaMin: 10,
      areaMax: 10,
      q: 'gác lửng',
      sort: 'price_desc',
      page: 3,
    });
  });

  it.each(['-1', '1.5', 'abc', '1e6', '0x10', '99999999999', '2147483648'])(
    'giá "%s" → 400 Giá không hợp lệ',
    (value) => {
      expect(errorOf({ priceMin: value })).toBe('Giá không hợp lệ');
      expect(errorOf({ priceMax: value })).toBe('Giá không hợp lệ');
    },
  );

  it.each(['-5', '2.5', 'x'])('diện tích "%s" → 400', (value) => {
    expect(errorOf({ areaMin: value })).toBe('Diện tích không hợp lệ');
    expect(errorOf({ areaMax: value })).toBe('Diện tích không hợp lệ');
  });

  it('giá/diện tích nhận nhiều giá trị (mảng) → 400', () => {
    expect(errorOf({ priceMin: ['1', '2'] })).toBe('Giá không hợp lệ');
    expect(errorOf({ areaMax: ['1'] })).toBe('Diện tích không hợp lệ');
  });

  it('min > max → 400', () => {
    expect(errorOf({ priceMin: '5', priceMax: '4' })).toBe('Khoảng giá không hợp lệ');
    expect(errorOf({ areaMin: '30', areaMax: '20' })).toBe(
      'Khoảng diện tích không hợp lệ',
    );
  });

  it.each(['0', '-1', '1.5', 'a', '1000000000'])('trang "%s" → 400', (value) => {
    expect(errorOf({ page: value })).toBe('Trang không hợp lệ');
  });

  it.each(['oldest', 'NEWEST', 'price'])('sort "%s" → 400', (value) => {
    expect(errorOf({ sort: value })).toBe('Cách sắp xếp không hợp lệ');
  });

  it('nhận đủ 3 kiểu sắp xếp', () => {
    for (const sort of ['newest', 'price_asc', 'price_desc']) {
      expect(parseSearchQuery({ sort }).sort).toBe(sort);
    }
  });

  it('districtCode mà không có provinceCode → 400', () => {
    expect(errorOf({ districtCode: '765' })).toBe(
      'Quận/huyện không thuộc tỉnh/thành đã chọn',
    );
  });

  it('từ khoá > 100 ký tự → 400; đúng 100 ký tự (sau trim) → được', () => {
    expect(errorOf({ q: 'a'.repeat(101) })).toBe('Từ khoá tối đa 100 ký tự');
    expect(parseSearchQuery({ q: ` ${'a'.repeat(100)} ` }).q).toBe('a'.repeat(100));
  });

  it('từ khoá dạng mảng → 400', () => {
    expect(errorOf({ q: ['a', 'b'] })).toBe('Từ khoá không hợp lệ');
  });
});

describe('escapeLike', () => {
  it('escape %, _ và \\', () => {
    expect(escapeLike('50%')).toBe('50\\%');
    expect(escapeLike('a_b')).toBe('a\\_b');
    expect(escapeLike('c:\\x')).toBe('c:\\\\x');
    expect(escapeLike('bình thường')).toBe('bình thường');
  });
});
