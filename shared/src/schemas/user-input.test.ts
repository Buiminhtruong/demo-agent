import { userInputSchema } from './user-input';

const staff = {
  employeeCode: ' s-00002 ',
  name: ' 山田 太郎 ',
  role: 'staff',
  facilityCode: ' F-TEST-01 ',
};

function issuesOf(input: unknown): { path: string; message: string }[] {
  const result = userInputSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

describe('userInputSchema', () => {
  it('staff không email: hợp lệ, trim, mã NV chữ hoa, mặc định full_time', () => {
    expect(userInputSchema.parse(staff)).toEqual({
      employeeCode: 'S-00002',
      name: '山田 太郎',
      role: 'staff',
      facilityCode: 'F-TEST-01',
      employmentType: 'full_time',
    });
  });

  it('email được trim và đổi chữ thường', () => {
    const parsed = userInputSchema.parse({ ...staff, email: '  Yamada@Example.COM ' });
    expect(parsed.email).toBe('yamada@example.com');
  });

  it('email chuỗi rỗng = không có email', () => {
    const parsed = userInputSchema.parse({ ...staff, email: '   ' });
    expect(parsed.email).toBeUndefined();
  });

  it('nhận đủ trường tuỳ chọn', () => {
    const parsed = userInputSchema.parse({
      ...staff,
      displayName: 'やまだ',
      title: '介護職員',
      employmentType: 'part_time',
      lockDate: '2027-03-31',
    });
    expect(parsed).toMatchObject({
      displayName: 'やまだ',
      title: '介護職員',
      employmentType: 'part_time',
      lockDate: '2027-03-31',
    });
  });

  it.each(['hq_admin', 'area_admin', 'facility_manager'])(
    '%s thiếu email → lỗi ADMIN_EMAIL_REQUIRED ở trường email',
    (role) => {
      expect(issuesOf({ ...staff, role })).toEqual([
        { path: 'email', message: 'ADMIN_EMAIL_REQUIRED' },
      ]);
    },
  );

  it('quản trị có email rỗng vẫn bị coi là thiếu email', () => {
    expect(issuesOf({ ...staff, role: 'facility_manager', email: '' })).toEqual([
      { path: 'email', message: 'ADMIN_EMAIL_REQUIRED' },
    ]);
  });

  it('quản trị có email hợp lệ: hợp lệ', () => {
    expect(
      userInputSchema.safeParse({ ...staff, role: 'facility_manager', email: 'm@example.com' })
        .success,
    ).toBe(true);
  });

  it('email sai định dạng → lỗi ở trường email', () => {
    const issues = issuesOf({ ...staff, role: 'facility_manager', email: 'abc@' });
    expect(issues.map((i) => i.path)).toContain('email');
  });

  it('tên trống (chỉ khoảng trắng) → lỗi ở trường name', () => {
    expect(issuesOf({ ...staff, name: '   ' }).map((i) => i.path)).toEqual(['name']);
  });

  it('tên 100 ký tự được, 101 ký tự bị từ chối', () => {
    expect(userInputSchema.safeParse({ ...staff, name: 'あ'.repeat(100) }).success).toBe(true);
    expect(issuesOf({ ...staff, name: 'あ'.repeat(101) }).map((i) => i.path)).toEqual(['name']);
  });

  it('mã nhân viên sai (ký tự lạ) → lỗi ở trường employeeCode', () => {
    expect(issuesOf({ ...staff, employeeCode: 'S_01' }).map((i) => i.path)).toEqual([
      'employeeCode',
    ]);
  });

  it('vai trò lạ → lỗi ở trường role', () => {
    expect(issuesOf({ ...staff, role: 'owner' }).map((i) => i.path)).toEqual(['role']);
  });

  it('thiếu mã cơ sở → lỗi ở trường facilityCode', () => {
    expect(issuesOf({ ...staff, facilityCode: ' ' }).map((i) => i.path)).toEqual(['facilityCode']);
  });

  it('hình thức làm việc lạ → lỗi ở trường employmentType', () => {
    expect(issuesOf({ ...staff, employmentType: 'intern' }).map((i) => i.path)).toEqual([
      'employmentType',
    ]);
  });

  it('ngày khoá sai định dạng hoặc không có thật → lỗi ở trường lockDate', () => {
    expect(issuesOf({ ...staff, lockDate: '2027/03/31' }).map((i) => i.path)).toEqual(['lockDate']);
    expect(issuesOf({ ...staff, lockDate: '2027-02-30' }).map((i) => i.path)).toEqual(['lockDate']);
  });
});
