import { ROLES, isRole } from './roles';

describe('roles', () => {
  it('ROLES đúng 4 giá trị theo thứ tự', () => {
    expect([...ROLES]).toEqual(['hq_admin', 'area_admin', 'facility_manager', 'staff']);
  });

  it('isRole nhận vai trò hợp lệ', () => {
    expect(isRole('staff')).toBe(true);
    expect(isRole('hq_admin')).toBe(true);
  });

  it('isRole từ chối giá trị lạ', () => {
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
    expect(isRole(1)).toBe(false);
  });
});
