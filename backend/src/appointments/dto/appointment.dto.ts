import { Transform } from 'class-transformer';
import {
  Allow,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AppointmentStatus } from '../appointment-state';
import { MESSAGE_MAX, REASON_MAX } from '../appointment.entity';

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

const MAX_INT = 2_147_483_647;

// class-validator chạy decorator từ DƯỚI lên, ValidationPipe dùng stopAtFirstError:
// kiểm "có nhập / đúng kiểu" đặt sát tên trường.
export class CreateAppointmentDto {
  @Max(MAX_INT, { message: 'Phòng không hợp lệ' })
  @Min(1, { message: 'Phòng không hợp lệ' })
  @IsInt({ message: 'Phòng không hợp lệ' })
  roomId: number;

  // Kiểm ở service (parseIsoDateTime + isValidSlot) để mọi lỗi giờ cùng một thông báo.
  @Allow()
  scheduledAt: unknown;

  @trim
  @Matches(/^\d{9,11}$/, { message: 'Số điện thoại phải gồm 9–11 chữ số' })
  @IsString({ message: 'Vui lòng nhập số điện thoại' })
  contactPhone: string;

  @IsOptional()
  @trim
  @MaxLength(MESSAGE_MAX, { message: 'Lời nhắn tối đa 500 ký tự' })
  @IsString({ message: 'Lời nhắn không hợp lệ' })
  message?: string;
}

export class DeclineAppointmentDto {
  @IsOptional()
  @trim
  @MaxLength(REASON_MAX, { message: 'Lý do tối đa 200 ký tự' })
  @IsString({ message: 'Lý do không hợp lệ' })
  reason?: string;
}

export class RescheduleAppointmentDto {
  @Allow()
  proposedAt: unknown;
}

export const LANDLORD_TABS = ['pending', 'accepted', 'closed'] as const;
export type LandlordTab = (typeof LANDLORD_TABS)[number];

export const TAB_STATUSES: Record<LandlordTab, AppointmentStatus[]> = {
  pending: ['pending', 'rescheduled'],
  accepted: ['accepted'],
  closed: ['declined', 'cancelled'],
};

export interface AppointmentRoomDto {
  id: number;
  title: string;
  coverUrl: string | null;
}

export interface TenantAppointmentDto {
  id: number;
  room: AppointmentRoomDto;
  scheduledAt: Date;
  proposedAt: Date | null;
  status: AppointmentStatus;
  isOverdue: boolean;
  declineReason: string | null;
  cancelReason: string | null;
  // `phone` chỉ có khi status = accepted.
  landlord: { fullName: string; phone?: string };
}

export interface LandlordAppointmentDto {
  id: number;
  room: AppointmentRoomDto;
  tenant: { fullName: string; phone: string };
  scheduledAt: Date;
  proposedAt: Date | null;
  message: string;
  status: AppointmentStatus;
  isOverdue: boolean;
  overlapsAccepted: boolean;
}

export interface AcceptAppointmentResult {
  appointment: LandlordAppointmentDto;
  overlapWarning: boolean;
}
