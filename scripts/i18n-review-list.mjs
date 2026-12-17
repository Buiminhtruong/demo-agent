// Generates the customer review list of UI texts (CSV) from the ja/vi locale files and the
// server email texts (shared/src/i18n/email-texts.json, listed under the `email.` keys).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import console from 'node:console';

export const HEADER = [
  'No',
  '画面 / Màn hình',
  'キー / Key',
  'ベトナム語(原文) / Tiếng Việt',
  '日本語 / Tiếng Nhật',
  '確認 (OK/修正) / Xác nhận',
  'コメント / Ghi chú',
];

// Screen id -> [Japanese name, Vietnamese name]. Object order = output order.
const SCREENS = {
  common: ['共通', 'Chung'],
  'S-01': ['ログイン', 'Đăng nhập'],
  'S-02': ['二段階認証', 'Xác thực 2 bước'],
  'S-03': ['パスワード再設定', 'Đặt lại mật khẩu'],
  'S-03b': ['パスワード変更', 'Đổi mật khẩu'],
  'S-04': ['チャット一覧', 'Danh sách trò chuyện'],
  'S-05': ['チャット(1対1)', 'Chat 1-1'],
  'S-06': ['メッセージ操作メニュー', 'Menu thao tác tin nhắn'],
  'S-07': ['グループチャット', 'Chat nhóm'],
  'S-08': ['既読者一覧', 'Danh sách người đã đọc'],
  'S-09': ['グループ情報', 'Thông tin nhóm'],
  'S-10': ['新規チャット', 'Trò chuyện mới'],
  'S-11': ['グループ作成', 'Tạo nhóm'],
  'S-12': ['添付ファイル選択', 'Chọn tệp đính kèm'],
  'S-13': ['画像・ファイルのプレビュー', 'Xem trước ảnh · tệp'],
  'S-14': ['メッセージ検索', 'Tìm kiếm tin nhắn'],
  'S-15': ['掲示板一覧', 'Danh sách bảng tin'],
  'S-16': ['投稿詳細', 'Chi tiết bài đăng'],
  'S-17': ['新規投稿', 'Bài đăng mới'],
  'S-18': ['設定', 'Cài đặt'],
  'S-19': ['通知設定', 'Cài đặt thông báo'],
  'S-20': ['PC版', 'Bản PC'],
  'A-common': ['A 共通', 'Quản trị chung'],
  'A-01': ['ダッシュボード', 'Dashboard'],
  'A-02': ['組織管理', 'Quản lý tổ chức'],
  'A-03': ['職員一覧', 'Danh sách nhân viên'],
  'A-04': ['職員登録・編集', 'Đăng ký · sửa nhân viên'],
  'A-05': ['CSV一括登録', 'Đăng ký hàng loạt CSV'],
  'A-06': ['権限設定', 'Phân quyền'],
  'A-07': ['グループ・掲示板管理', 'Quản lý nhóm · bảng tin'],
  'A-08': ['監査ログ', 'Nhật ký kiểm toán'],
  'A-09': ['保管・セキュリティ設定', 'Cài đặt lưu trữ · bảo mật'],
  email: ['メール', 'Email'],
};

const SCREEN_ORDER = Object.keys(SCREENS);

// Key prefix -> screen id. The longest prefix wins.
const PREFIXES = {
  'auth.login': 'S-01',
  'auth.twoFactor': 'S-02',
  'auth.resetPassword': 'S-03',
  'auth.changePassword': 'S-03b',
  'chat.list': 'S-04',
  'chat.room': 'S-05',
  'chat.messageMenu': 'S-06',
  'chat.group': 'S-07',
  'chat.readers': 'S-08',
  'chat.groupInfo': 'S-09',
  'chat.newChat': 'S-10',
  'chat.newGroup': 'S-11',
  'chat.attach': 'S-12',
  'chat.preview': 'S-13',
  'chat.search': 'S-14',
  'board.list': 'S-15',
  'board.detail': 'S-16',
  'board.compose': 'S-17',
  'settings.top': 'S-18',
  'settings.notifications': 'S-19',
  pc: 'S-20',
  'admin.dashboard': 'A-01',
  'admin.org': 'A-02',
  'admin.staffList': 'A-03',
  'admin.staffForm': 'A-04',
  'admin.csv': 'A-05',
  permissions: 'A-06',
  'admin.groups': 'A-07',
  'admin.audit': 'A-08',
  'admin.security': 'A-09',
  admin: 'A-common',
  email: 'email',
};

const SORTED_PREFIXES = Object.keys(PREFIXES).sort((a, b) => b.length - a.length);

function screenId(key) {
  for (const p of SORTED_PREFIXES) {
    if (key === p || key.startsWith(`${p}.`)) return PREFIXES[p];
  }
  return 'common';
}

function label(id) {
  const [ja, vi] = SCREENS[id];
  if (id === 'common' || id === 'A-common' || id === 'email') return `${ja} / ${vi}`;
  return `${id.replace('b', '')} ${ja} / ${vi}`;
}

export function screenOf(key) {
  return label(screenId(key));
}

export function flatten(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object') out.push(...flatten(v, key));
    else out.push([key, String(v)]);
  }
  return out;
}

export function buildRows(ja, vi) {
  const jaEntries = flatten(ja);
  const viMap = new Map(flatten(vi));
  const jaKeys = new Set(jaEntries.map(([k]) => k));
  const missingInVi = jaEntries.map(([k]) => k).filter((k) => !viMap.has(k));
  const missingInJa = [...viMap.keys()].filter((k) => !jaKeys.has(k));
  if (missingInVi.length || missingInJa.length) {
    const parts = [];
    if (missingInVi.length) parts.push(`missing in vi: ${missingInVi.join(', ')}`);
    if (missingInJa.length) parts.push(`missing in ja: ${missingInJa.join(', ')}`);
    throw new Error(parts.join('; '));
  }
  const items = jaEntries.map(([key, jaText], index) => ({
    key,
    jaText,
    index,
    order: SCREEN_ORDER.indexOf(screenId(key)),
  }));
  // Array.sort is stable, but compare the file index explicitly to be safe.
  items.sort((a, b) => a.order - b.order || a.index - b.index);
  return items.map((it, i) => [
    i + 1,
    screenOf(it.key),
    it.key,
    viMap.get(it.key),
    it.jaText,
    '',
    '',
  ]);
}

function field(value) {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCsv(rows) {
  const bom = String.fromCharCode(0xfeff);
  return `${bom}${rows.map((r) => r.map(field).join(',')).join('\r\n')}\r\n`;
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** ja/vi trees to review: the app locale files plus the email texts under `email`. */
export function loadSources(root) {
  const dir = resolve(root, 'frontend/src/i18n/locales');
  const emails = readJson(resolve(root, 'shared/src/i18n/email-texts.json'));
  const ja = readJson(resolve(dir, 'ja.json'));
  const vi = readJson(resolve(dir, 'vi.json'));
  if ('email' in ja || 'email' in vi)
    throw new Error('locale files must not use the reserved key: email');
  return { ja: { ...ja, email: emails.ja }, vi: { ...vi, email: emails.vi } };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let rows;
  try {
    const { ja, vi } = loadSources(root);
    rows = buildRows(ja, vi);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const outDir = resolve(root, 'docs/i18n');
  mkdirSync(outDir, { recursive: true });
  const file = resolve(outDir, 'text-review-list.csv');
  writeFileSync(file, toCsv([HEADER, ...rows]), 'utf8');
  console.log(`file=${file} rows=${rows.length}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
