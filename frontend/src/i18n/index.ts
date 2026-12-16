import ja from './ja.json';

/** Lấy câu tiếng Nhật theo khóa dạng `nhom.ten` (vd `health.ok`). Không có khóa → trả chính khóa. */
export function t(key: string): string {
  let node: unknown = ja;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return key;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : key;
}
