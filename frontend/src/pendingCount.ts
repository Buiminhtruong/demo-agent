import { api } from './api/client';

// Trang "Lịch hẹn" của chủ trọ báo cho Header tải lại số lịch chờ sau mỗi thao tác.
export const PENDING_CHANGED = 'pending-appointments-changed';

export function notifyPendingChanged(): void {
  window.dispatchEvent(new Event(PENDING_CHANGED));
}

export async function fetchPendingCount(): Promise<number> {
  const { count } = await api<{ count: number }>('/api/landlord/appointments/pending-count');
  return count;
}
