import {
  ADMIN_ROLES,
  EMPLOYMENT_TYPES,
  FACILITY_STATUSES,
  FACILITY_TYPES,
  isAdminRole,
  USER_STATUSES,
} from './org';

describe('hằng số tổ chức', () => {
  it('loại cơ sở, trạng thái cơ sở/nhân viên, hình thức làm việc đúng giá trị', () => {
    expect(FACILITY_TYPES).toEqual(['headquarters', 'area_office', 'care']);
    expect(FACILITY_STATUSES).toEqual(['active', 'closed']);
    expect(USER_STATUSES).toEqual(['active', 'locked', 'retired']);
    expect(EMPLOYMENT_TYPES).toEqual(['full_time', 'part_time', 'contract']);
  });

  it('vai trò quản trị là hq_admin, area_admin, facility_manager', () => {
    expect(ADMIN_ROLES).toEqual(['hq_admin', 'area_admin', 'facility_manager']);
  });
});

describe('isAdminRole', () => {
  it.each(['hq_admin', 'area_admin', 'facility_manager'] as const)('%s là quản trị', (role) => {
    expect(isAdminRole(role)).toBe(true);
  });

  it('staff không phải quản trị', () => {
    expect(isAdminRole('staff')).toBe(false);
  });
});
