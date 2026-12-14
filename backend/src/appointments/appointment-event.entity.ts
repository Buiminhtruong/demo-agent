import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AppointmentStatus } from './appointment-state';
import { Appointment } from './appointment.entity';

// Lịch sử đổi trạng thái: một dòng mỗi lần đổi (cả lúc tạo: fromStatus = null).
@Entity()
export class AppointmentEvent {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  appointmentId: number;

  @ManyToOne(() => Appointment, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'appointmentId' })
  appointment: Appointment;

  @Column({ type: 'varchar', length: 20, nullable: true, default: null })
  fromStatus: AppointmentStatus | null;

  @Column({ type: 'varchar', length: 20 })
  toStatus: AppointmentStatus;

  // null = hệ thống (vd xoá phòng, admin ẩn phòng/khoá tài khoản).
  @Column({ type: 'integer', nullable: true, default: null })
  actorId: number | null;

  @Column({ type: 'timestamptz' })
  at: Date;
}
