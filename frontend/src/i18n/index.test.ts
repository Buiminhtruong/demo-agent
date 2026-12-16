import { t } from './index';

describe('t', () => {
  it('trả câu tiếng Nhật theo khóa', () => {
    expect(t('app.name')).toBe('施設トーク');
    expect(t('health.checking')).toBe('サーバーに接続中…');
    expect(t('health.ok')).toBe('サーバーに接続しました');
    expect(t('health.error')).toBe(
      'サーバーに接続できません。しばらくしてから再度お試しください。',
    );
  });

  it('khóa không có → trả chính khóa', () => {
    expect(t('khong.co')).toBe('khong.co');
    expect(t('app')).toBe('app');
    expect(t('')).toBe('');
  });
});
