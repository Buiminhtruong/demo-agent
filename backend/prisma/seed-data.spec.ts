import { isAdminRole, ROLES, userInputSchema } from '@shisetsu/shared';
import { buildSeedData } from './seed-data';

describe('buildSeedData', () => {
  const data = buildSeedData();

  it('đúng 8 khu vực R-01..R-08 với tên tiếng Nhật', () => {
    expect(data.regions).toEqual([
      { code: 'R-01', name: '北海道エリア' },
      { code: 'R-02', name: '東北エリア' },
      { code: 'R-03', name: '関東エリア' },
      { code: 'R-04', name: '中部エリア' },
      { code: 'R-05', name: '関西エリア' },
      { code: 'R-06', name: '中国エリア' },
      { code: 'R-07', name: '四国エリア' },
      { code: 'R-08', name: '九州エリア' },
    ]);
  });

  it('239 cơ sở: 1 本社 (không khu vực), 8 văn phòng khu vực, 230 cơ sở chăm sóc', () => {
    expect(data.facilities).toHaveLength(239);
    const hq = data.facilities.filter((f) => f.type === 'headquarters');
    expect(hq).toEqual([
      expect.objectContaining({ code: 'HQ-001', name: '本社', regionCode: null }),
    ]);
    const offices = data.facilities.filter((f) => f.type === 'area_office');
    expect(offices.map((f) => [f.code, f.regionCode])).toEqual(
      data.regions.map((r, i) => [`AO-0${i + 1}`, r.code]),
    );
    expect(data.facilities.filter((f) => f.type === 'care')).toHaveLength(230);
  });

  it('cơ sở chăm sóc chia đều 8 khu vực (28–29 mỗi khu vực), mã CB-<RR>-<NNN> trừ 2 cơ sở test', () => {
    const care = data.facilities.filter((f) => f.type === 'care');
    for (const region of data.regions) {
      const n = care.filter((f) => f.regionCode === region.code).length;
      expect(n).toBeGreaterThanOrEqual(28);
      expect(n).toBeLessThanOrEqual(29);
    }
    const r01 = care.filter((f) => f.regionCode === 'R-01').map((f) => f.code);
    expect(r01.slice(0, 2)).toEqual(['F-TEST-01', 'F-TEST-02']);
    const others = care.map((f) => f.code).filter((c) => !c.startsWith('F-TEST-'));
    expect(others).toHaveLength(228);
    for (const code of others) expect(code).toMatch(/^CB-0[1-8]-\d{3}$/);
  });

  it('mọi cơ sở trừ 本社 có khu vực tồn tại; mã cơ sở không trùng', () => {
    const regionCodes = new Set(data.regions.map((r) => r.code));
    for (const f of data.facilities) {
      if (f.type === 'headquarters') continue;
      expect(regionCodes.has(f.regionCode as string)).toBe(true);
    }
    expect(new Set(data.facilities.map((f) => f.code)).size).toBe(239);
  });

  it('đúng 4.000 nhân viên: 5 hq_admin, 8 area_admin, 230 facility_manager, còn lại staff', () => {
    expect(data.users).toHaveLength(4000);
    const count = (role: string) => data.users.filter((u) => u.role === role).length;
    expect(count('hq_admin')).toBe(5);
    expect(count('area_admin')).toBe(8);
    expect(count('facility_manager')).toBe(230);
    expect(count('staff')).toBe(3757);
    expect(ROLES.every((r) => count(r) > 0)).toBe(true);
  });

  it('mỗi cơ sở chăm sóc có đúng 1 facility_manager, trùng managerEmployeeCode của cơ sở', () => {
    for (const f of data.facilities.filter((x) => x.type === 'care')) {
      const managers = data.users.filter(
        (u) => u.role === 'facility_manager' && u.facilityCode === f.code,
      );
      expect(managers).toHaveLength(1);
      expect(f.managerEmployeeCode).toBe(managers[0].employeeCode);
    }
    for (const f of data.facilities.filter((x) => x.type !== 'care')) {
      expect(f.managerEmployeeCode).toBeNull();
    }
  });

  it('vai trò đúng loại cơ sở: hq_admin ở 本社, area_admin ở văn phòng khu vực, staff ở cơ sở chăm sóc', () => {
    const typeOf = new Map(data.facilities.map((f) => [f.code, f.type]));
    for (const u of data.users) {
      const type = typeOf.get(u.facilityCode);
      if (u.role === 'hq_admin') expect(type).toBe('headquarters');
      if (u.role === 'area_admin') expect(type).toBe('area_office');
      if (u.role === 'facility_manager' || u.role === 'staff') expect(type).toBe('care');
    }
    const officeAdmins = data.users
      .filter((u) => u.role === 'area_admin')
      .map((u) => u.facilityCode);
    expect(new Set(officeAdmins).size).toBe(8);
  });

  it('mọi nhân viên có mã cơ sở tồn tại', () => {
    const codes = new Set(data.facilities.map((f) => f.code));
    for (const u of data.users) expect(codes.has(u.facilityCode)).toBe(true);
  });

  it('mọi quản trị có email <mã nv thường>@example.com; khoảng một nửa staff có email', () => {
    for (const u of data.users.filter((x) => isAdminRole(x.role))) {
      expect(u.email).toBe(`${u.employeeCode.toLowerCase()}@example.com`);
    }
    const staff = data.users.filter((u) => u.role === 'staff');
    const withEmail = staff.filter((u) => u.email !== null).length;
    expect(withEmail / staff.length).toBeGreaterThan(0.4);
    expect(withEmail / staff.length).toBeLessThan(0.6);
  });

  it('mã NV và email không trùng', () => {
    expect(new Set(data.users.map((u) => u.employeeCode)).size).toBe(4000);
    const emails = data.users.map((u) => u.email).filter((e) => e !== null);
    expect(new Set(emails).size).toBe(emails.length);
  });

  it('có staff part_time, contract và vài người có ngày khoá trong tương lai', () => {
    const staff = data.users.filter((u) => u.role === 'staff');
    expect(staff.some((u) => u.employmentType === 'part_time')).toBe(true);
    expect(staff.some((u) => u.employmentType === 'contract')).toBe(true);
    const locked = data.users.filter((u) => u.lockDate !== null);
    expect(locked.length).toBeGreaterThan(0);
    expect(locked.length).toBeLessThan(100);
    // Ngày cố định ở tương lai xa (2099) để không bao giờ thành quá khứ.
    for (const u of locked) expect(u.lockDate).toMatch(/^2099-\d{2}-\d{2}$/);
  });

  it('mọi nhân viên qua được userInputSchema (đúng quy tắc nhập)', () => {
    for (const u of data.users) {
      const result = userInputSchema.safeParse({
        ...u,
        email: u.email ?? undefined,
        title: u.title ?? undefined,
        lockDate: u.lockDate ?? undefined,
      });
      expect(result.success).toBe(true);
    }
  });

  it('gọi 2 lần ra cùng kết quả', () => {
    expect(buildSeedData()).toEqual(data);
  });

  it('4 tài khoản test đúng vai trò, cơ sở; T-STAFF-01 không email', () => {
    const byCode = new Map(data.users.map((u) => [u.employeeCode, u]));
    expect(byCode.get('T-HQ-01')).toMatchObject({ role: 'hq_admin', facilityCode: 'HQ-001' });
    expect(byCode.get('T-AREA-01')).toMatchObject({ role: 'area_admin', facilityCode: 'AO-01' });
    expect(byCode.get('T-FAC-01')).toMatchObject({
      role: 'facility_manager',
      facilityCode: 'F-TEST-01',
    });
    expect(byCode.get('T-STAFF-01')).toMatchObject({
      role: 'staff',
      facilityCode: 'F-TEST-01',
      email: null,
    });
    const fTest01 = data.facilities.find((f) => f.code === 'F-TEST-01');
    expect(fTest01?.managerEmployeeCode).toBe('T-FAC-01');
  });
});
