import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Room } from '../rooms/room.entity';
import { User } from '../users/user.entity';
import { AppointmentStatus } from './appointment-state';

export const MESSAGE_MAX = 500;
export const REASON_MAX = 200;

@Entity()
// Một người thuê tối đa MỘT lịch đang mở cho một phòng — chặn ở mức DB để hai
// lần bấm gửi cùng lúc không cùng tạo được.
@Index('UQ_appointment_open_per_tenant_room', ['tenantId', 'roomId'], {
  unique: true,
  where: `"status" IN ('pending', 'rescheduled', 'accepted')`,
})
@Index(['roomId', 'status'])
@Index(['tenantId', 'createdAt'])
export class Appointment {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  roomId: number;

  @ManyToOne(() => Room, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'roomId' })
  room: Room;

  @Column()
  tenantId: number;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenantId' })
  tenant: User;

  // Lưu thời điểm tuyệt đối (timestamptz, UTC); kiểm/hiển thị theo giờ VN.
  @Index()
  @Column({ type: 'timestamptz' })
  scheduledAt: Date;

  // Giờ chủ trọ đề xuất lại (chỉ có khi status = rescheduled).
  @Column({ type: 'timestamptz', nullable: true, default: null })
  proposedAt: Date | null;

  @Column({ type: 'varchar', length: 20 })
  contactPhone: string;

  @Column({ type: 'varchar', length: MESSAGE_MAX, default: '' })
  message: string;

  @Column({ type: 'varchar', length: 20 })
  status: AppointmentStatus;

  @Column({ type: 'varchar', length: REASON_MAX, nullable: true, default: null })
  declineReason: string | null;

  @Column({ type: 'varchar', length: REASON_MAX, nullable: true, default: null })
  cancelReason: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
