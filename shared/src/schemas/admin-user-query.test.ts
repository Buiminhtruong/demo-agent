import { adminUserQuerySchema } from './admin-user-query';

const UUID = '3f2b8c1e-4a5d-4e6f-9a7b-1c2d3e4f5a6b';

describe('adminUserQuerySchema', () => {
  it('không truyền gì → page 1, pageSize 50', () => {
    expect(adminUserQuerySchema.parse({})).toEqual({ page: 1, pageSize: 50 });
  });

  it('nhận chuỗi số từ query string và đổi thành số', () => {
    expect(adminUserQuerySchema.parse({ page: '3', pageSize: '20' })).toEqual({
      page: 3,
      pageSize: 20,
    });
  });

  it('nhận đủ trường hợp lệ (facilityId uuid, status)', () => {
    expect(
      adminUserQuerySchema.parse({ facilityId: UUID, status: 'locked', page: 2, pageSize: 1 }),
    ).toEqual({ facilityId: UUID, status: 'locked', page: 2, pageSize: 1 });
  });

  it('biên pageSize: 1 và 50 được; 0 và 51 lỗi', () => {
    expect(adminUserQuerySchema.safeParse({ pageSize: '1' }).success).toBe(true);
    expect(adminUserQuerySchema.safeParse({ pageSize: '50' }).success).toBe(true);
    expect(adminUserQuerySchema.safeParse({ pageSize: '0' }).success).toBe(false);
    expect(adminUserQuerySchema.safeParse({ pageSize: '51' }).success).toBe(false);
  });

  it.each([['0'], ['-1'], [0], [-1]])('page %p → lỗi', (page) => {
    expect(adminUserQuerySchema.safeParse({ page }).success).toBe(false);
  });

  it.each([['abc'], ['1.5'], [1.5], [''], ['1e2'], [null], [['1', '2']]])(
    'page không phải số nguyên dương (%p) → lỗi',
    (page) => {
      expect(adminUserQuerySchema.safeParse({ page }).success).toBe(false);
    },
  );

  it('thừa trường → lỗi', () => {
    expect(adminUserQuerySchema.safeParse({ page: 1, role: 'staff' }).success).toBe(false);
  });

  it.each([['khong-phai-uuid'], [''], ['F-TEST-01'], [123]])('facilityId sai (%p) → lỗi', (id) => {
    expect(adminUserQuerySchema.safeParse({ facilityId: id }).success).toBe(false);
  });

  it('status lạ → lỗi', () => {
    expect(adminUserQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });

  it('query không phải object → lỗi', () => {
    expect(adminUserQuerySchema.safeParse(null).success).toBe(false);
    expect(adminUserQuerySchema.safeParse('page=1').success).toBe(false);
  });
});
