import type { AppointmentStatus } from '../api/types';

const LABELS: Record<AppointmentStatus, { text: string; cls: string }> = {
  pending: { text: 'Chờ chủ trọ', cls: 'wait' },
  accepted: { text: 'Đã đồng ý', cls: 'ok' },
  declined: { text: 'Đã từ chối', cls: 'no' },
  rescheduled: { text: 'Chủ trọ đề xuất giờ khác', cls: 're' },
  cancelled: { text: 'Đã huỷ', cls: 'late' },
};

export default function StatusBadge({ status, isOverdue }: { status: AppointmentStatus; isOverdue: boolean }) {
  const { text, cls } = isOverdue ? { text: 'Quá hạn', cls: 'late' } : LABELS[status];
  return <span className={`st ${cls}`}>{text}</span>;
}
