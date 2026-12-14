import { ConflictException } from '@nestjs/common';

export const APPOINTMENT_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'rescheduled',
  'cancelled',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

// Lịch "đang mở": chưa từ chối, chưa huỷ.
export const OPEN_STATUSES: AppointmentStatus[] = [
  'pending',
  'rescheduled',
  'accepted',
];

export type Action =
  | 'accept'
  | 'decline'
  | 'reschedule'
  | 'acceptReschedule'
  | 'declineReschedule'
  | 'cancel';
export type Actor = 'tenant' | 'landlord' | 'system';

export const INVALID_TRANSITION =
  'Lịch hẹn đã đổi trạng thái, không thực hiện được thao tác này';
export const OVERDUE_MESSAGE = 'Lịch hẹn đã quá hạn';

// Sơ đồ trạng thái mục 7 của spec — nguồn duy nhất.
const TABLE: Record<
  Actor,
  Partial<Record<Action, Partial<Record<AppointmentStatus, AppointmentStatus>>>>
> = {
  landlord: {
    accept: { pending: 'accepted' },
    decline: { pending: 'declined' },
    reschedule: { pending: 'rescheduled' },
  },
  tenant: {
    acceptReschedule: { rescheduled: 'accepted' },
    declineReschedule: { rescheduled: 'cancelled' },
    cancel: {
      pending: 'cancelled',
      rescheduled: 'cancelled',
      accepted: 'cancelled',
    },
  },
  system: {
    cancel: {
      pending: 'cancelled',
      rescheduled: 'cancelled',
      accepted: 'cancelled',
    },
  },
};

export function transition(
  a: { status: AppointmentStatus },
  action: Action,
  actor: Actor,
): AppointmentStatus {
  const next = TABLE[actor][action]?.[a.status];
  if (!next) throw new ConflictException(INVALID_TRANSITION);
  return next;
}

// Thao tác không cho làm khi lịch đã quá hạn (vẫn cho từ chối / huỷ).
export const BLOCKED_WHEN_OVERDUE: Action[] = [
  'accept',
  'acceptReschedule',
  'reschedule',
];

// Quá hạn = giờ cần trả lời đã tới mà lịch vẫn chờ: pending theo giờ người thuê
// đề xuất; rescheduled theo giờ chủ trọ đề xuất lại. Tính lúc đọc, không lưu.
export function isOverdue(
  a: { status: AppointmentStatus; scheduledAt: Date; proposedAt: Date | null },
  now: Date,
): boolean {
  if (a.status === 'pending') return a.scheduledAt.getTime() <= now.getTime();
  if (a.status === 'rescheduled') {
    const at = a.proposedAt ?? a.scheduledAt;
    return at.getTime() <= now.getTime();
  }
  return false;
}
