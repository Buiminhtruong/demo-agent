import { assertTestDatabaseUrl } from './test-database-url';

describe('assertTestDatabaseUrl', () => {
  it('chấp nhận DB có tên kết thúc bằng _test', () => {
    const url = 'postgresql://u:p@localhost:5433/shisetsu_test';
    expect(assertTestDatabaseUrl(url)).toBe(url);
  });

  it('chấp nhận URL có query string', () => {
    const url = 'postgresql://u:p@localhost:5433/shisetsu_test?schema=public';
    expect(assertTestDatabaseUrl(url)).toBe(url);
  });

  it('từ chối DB dev (shisetsu)', () => {
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/shisetsu')).toThrow(
      /_test/,
    );
  });

  it('từ chối tên chỉ chứa test ở đầu', () => {
    expect(() => assertTestDatabaseUrl('postgresql://u:p@localhost:5433/test_shisetsu')).toThrow(
      /_test/,
    );
  });

  it('từ chối URL không hợp lệ và không lộ mật khẩu trong lỗi', () => {
    expect(() => assertTestDatabaseUrl('khong-phai-url')).toThrow(/_test/);
    expect(() =>
      assertTestDatabaseUrl('postgresql://u:matkhau123@localhost:5433/shisetsu'),
    ).toThrow(/^(?!.*matkhau123)/s);
  });
});
