import { ROLES } from '../constants/roles';
import {
  DEFAULT_LOGIN_MAX_ATTEMPTS,
  DEFAULT_TWO_FACTOR_ADMIN_REQUIRED,
  DEFAULT_TWO_FACTOR_STAFF_REQUIRED,
  loginMaxAttemptsSettingSchema,
  PERMISSION_ACTIONS,
  PERMISSION_MATRIX,
  PERMISSION_SCOPES,
  SETTING_KEYS,
  staffGroupSettingSchema,
} from './permission-matrix';
import * as matrixModule from './permission-matrix';

describe('PERMISSION_ACTIONS', () => {
  it('đúng 9 quyền theo thứ tự màn A-06', () => {
    expect([...PERMISSION_ACTIONS]).toEqual([
      'chat.use',
      'group.create_facility',
      'group.create_cross_facility',
      'board.post_own_facility',
      'board.post_wide',
      'account.manage',
      'content.delete_others',
      'system.manage',
      'audit.view',
    ]);
  });
});

describe('PERMISSION_MATRIX (kế hoạch C4 / màn A-06)', () => {
  // Thứ tự cột: hq_admin, area_admin, facility_manager, staff
  const EXPECTED: Record<string, [string, string, string, string]> = {
    'chat.use': ['all', 'all', 'all', 'all'],
    'group.create_facility': ['all', 'region', 'facility', 'toggle'],
    'group.create_cross_facility': ['all', 'region', 'none', 'none'],
    'board.post_own_facility': ['all', 'region', 'facility', 'none'],
    'board.post_wide': ['all', 'region', 'none', 'none'],
    'account.manage': ['all', 'region', 'facility', 'none'],
    'content.delete_others': ['all', 'region', 'facility', 'none'],
    'system.manage': ['all', 'none', 'none', 'none'],
    'audit.view': ['all', 'region', 'none', 'none'],
  };

  it.each(Object.entries(EXPECTED))('%s khớp từng ô', (action, scopes) => {
    const row = PERMISSION_MATRIX[action as keyof typeof PERMISSION_MATRIX];
    expect(ROLES.map((r) => row[r])).toEqual(scopes);
  });

  it('mọi quyền × mọi vai trò đều có phạm vi hợp lệ, không thừa dòng/cột', () => {
    expect(Object.keys(PERMISSION_MATRIX).sort()).toEqual([...PERMISSION_ACTIONS].sort());
    for (const action of PERMISSION_ACTIONS) {
      expect(Object.keys(PERMISSION_MATRIX[action]).sort()).toEqual([...ROLES].sort());
      for (const role of ROLES) {
        expect(PERMISSION_SCOPES).toContain(PERMISSION_MATRIX[action][role]);
      }
    }
  });

  it('staff chỉ có chat + tạo nhóm cơ sở theo công tắc', () => {
    const staff = PERMISSION_ACTIONS.filter((a) => PERMISSION_MATRIX[a].staff !== 'none');
    expect(staff).toEqual(['chat.use', 'group.create_facility']);
  });

  it('không sửa được lúc chạy (đóng băng)', () => {
    expect(Object.isFrozen(PERMISSION_MATRIX)).toBe(true);
    expect(Object.isFrozen(PERMISSION_MATRIX['system.manage'])).toBe(true);
    expect(() => {
      (PERMISSION_MATRIX['system.manage'] as Record<string, string>).staff = 'all';
    }).toThrow();
    expect(PERMISSION_MATRIX['system.manage'].staff).toBe('none');
  });
});

describe('chữ hiển thị không nằm trong shared (chỉ ở frontend/src/i18n/ja.json)', () => {
  it('module bảng quyền không xuất nhãn tiếng Nhật', () => {
    expect(Object.keys(matrixModule)).not.toContain('PERMISSION_LABELS_JA');
    const japanese = /[぀-ヿ一-鿿]/;
    for (const value of Object.values(matrixModule)) {
      if (typeof value === 'object' && value !== null && !('safeParse' in value)) {
        expect(JSON.stringify(value)).not.toMatch(japanese);
      }
    }
  });
});

describe('login max attempts setting', () => {
  it('has the app_settings key and default 5', () => {
    expect(SETTING_KEYS.loginMaxAttempts).toBe('login_max_attempts');
    expect(DEFAULT_LOGIN_MAX_ATTEMPTS).toBe(5);
  });

  it.each([3, 5, 10])('accepts { value: %s }', (value) => {
    expect(loginMaxAttemptsSettingSchema.parse({ value })).toEqual({ value });
  });

  it.each([
    ['below min', { value: 2 }],
    ['above max', { value: 11 }],
    ['fraction', { value: 4.5 }],
    ['string', { value: '5' }],
    ['null', { value: null }],
    ['missing value', {}],
    ['extra field', { value: 5, x: 1 }],
    ['not an object', 5],
  ])('rejects %s', (_label, body) => {
    expect(loginMaxAttemptsSettingSchema.safeParse(body).success).toBe(false);
  });
});

describe('two-step verification settings', () => {
  it('has the app_settings keys; admins required by default, staff not', () => {
    expect(SETTING_KEYS.twoFactorAdminRequired).toBe('two_factor_admin_required');
    expect(SETTING_KEYS.twoFactorStaffRequired).toBe('two_factor_staff_required');
    expect(DEFAULT_TWO_FACTOR_ADMIN_REQUIRED).toBe(true);
    expect(DEFAULT_TWO_FACTOR_STAFF_REQUIRED).toBe(false);
  });
});

describe('công tắc cho phép nhân viên tạo nhóm', () => {
  it('khóa lưu trong app_settings', () => {
    expect(SETTING_KEYS.staffCanCreateGroup).toBe('staff_can_create_group');
  });

  it.each([true, false])('nhận { enabled: %s }', (enabled) => {
    expect(staffGroupSettingSchema.parse({ enabled })).toEqual({ enabled });
  });

  it.each([
    ['chuỗi "true"', { enabled: 'true' }],
    ['số 1', { enabled: 1 }],
    ['null', { enabled: null }],
    ['thiếu enabled', {}],
    ['thừa trường', { enabled: true, x: 1 }],
    ['không phải object', true],
  ])('từ chối %s', (_label, body) => {
    expect(staffGroupSettingSchema.safeParse(body).success).toBe(false);
  });
});
