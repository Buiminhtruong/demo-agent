import { PERMISSION_ACTIONS } from '@shisetsu/shared';
import { t } from './index';
import { permissionLabel, permissionLabelKey } from './permissions';

describe('nhãn quyền (màn A-06)', () => {
  it('khóa i18n không chứa dấu chấm của tên quyền (t() tách khóa theo dấu chấm)', () => {
    expect(permissionLabelKey('chat.use')).toBe('permissions.actions.chat_use');
    expect(permissionLabelKey('group.create_cross_facility')).toBe(
      'permissions.actions.group_create_cross_facility',
    );
  });

  it.each([...PERMISSION_ACTIONS])('%s có nhãn tiếng Nhật trong ja.json', (action) => {
    const key = permissionLabelKey(action);
    expect(t(key)).not.toBe(key);
    expect(permissionLabel(action).trim().length).toBeGreaterThan(0);
  });

  it('nhãn đúng theo kế hoạch A-06', () => {
    expect(permissionLabel('chat.use')).toBe('チャット');
    expect(permissionLabel('group.create_facility')).toBe('施設内グループ作成');
    expect(permissionLabel('system.manage')).toBe('CSV登録・保存/セキュリティ設定');
    expect(permissionLabel('audit.view')).toBe('ログ閲覧');
  });
});
