import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { Clock } from '../common/clock';
import { AppointmentEvent } from './appointment-event.entity';
import {
  Action,
  Actor,
  AppointmentStatus,
  OPEN_STATUSES,
  transition,
} from './appointment-state';
import { Appointment } from './appointment.entity';

export const ROOM_NOT_VISIBLE_REASON = 'Phòng không còn hiển thị';

// Phần lịch hẹn mà module khác (phòng, admin) cần dùng. Tách khỏi
// AppointmentsService để RoomsModule import được mà không vòng phụ thuộc.
@Injectable()
export class AppointmentLifecycleService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly clock: Clock,
  ) {}

  // Đổi trạng thái một lịch ĐÃ khoá dòng (trong transaction của người gọi) và
  // ghi một AppointmentEvent. Bước không hợp lệ → ConflictException.
  async apply(
    manager: EntityManager,
    appointment: Appointment,
    action: Action,
    actor: Actor,
    actorId: number | null,
    changes: Partial<Appointment> = {},
  ): Promise<AppointmentStatus> {
    const next = transition(appointment, action, actor);
    await manager
      .getRepository(Appointment)
      .update({ id: appointment.id }, { ...changes, status: next });
    await this.recordEvent(manager, appointment.id, appointment.status, next, actorId);
    return next;
  }

  async recordEvent(
    manager: EntityManager,
    appointmentId: number,
    fromStatus: AppointmentStatus | null,
    toStatus: AppointmentStatus,
    actorId: number | null,
  ): Promise<void> {
    await manager.getRepository(AppointmentEvent).insert({
      appointmentId,
      fromStatus,
      toStatus,
      actorId,
      at: this.clock.now(),
    });
  }

  // Huỷ mọi lịch đang mở của một phòng (xoá mềm phòng, admin ẩn phòng/khoá chủ
  // trọ). Truyền `manager` để chạy chung transaction với thao tác gây ra.
  cancelOpenAppointmentsForRoom(
    roomId: number,
    reason: string,
    manager?: EntityManager,
  ): Promise<void> {
    return this.cancelOpen({ roomId }, reason, manager);
  }

  // Huỷ mọi lịch đang mở của một người thuê (admin khoá tài khoản người thuê).
  cancelOpenAppointmentsForTenant(
    tenantId: number,
    reason: string,
    manager?: EntityManager,
  ): Promise<void> {
    return this.cancelOpen({ tenantId }, reason, manager);
  }

  // Người thuê có lịch hẹn (bất kỳ trạng thái) với phòng — để xem phòng bị ẩn.
  async tenantHasAppointment(tenantId: number, roomId: number): Promise<boolean> {
    return this.dataSource
      .getRepository(Appointment)
      .existsBy({ tenantId, roomId });
  }

  // Số lịch đang chờ (pending, chưa quá hạn) theo từng phòng.
  async pendingCountsByRoom(roomIds: number[]): Promise<Map<number, number>> {
    if (roomIds.length === 0) return new Map();
    const rows: { roomId: number; count: string }[] = await this.dataSource
      .getRepository(Appointment)
      .createQueryBuilder('a')
      .select('a.roomId', 'roomId')
      .addSelect('COUNT(*)', 'count')
      .where({ roomId: In(roomIds), status: 'pending' })
      .andWhere('a.scheduledAt > :now', { now: this.clock.now() })
      .groupBy('a.roomId')
      .getRawMany();
    return new Map(rows.map((r) => [Number(r.roomId), Number(r.count)]));
  }

  private async cancelOpen(
    where: { roomId: number } | { tenantId: number },
    reason: string,
    manager?: EntityManager,
  ): Promise<void> {
    const run = async (m: EntityManager) => {
      const open = await m
        .getRepository(Appointment)
        .createQueryBuilder('a')
        .setLock('pessimistic_write')
        .where(where)
        .andWhere('a.status IN (:...open)', { open: OPEN_STATUSES })
        .orderBy('a.id')
        .getMany();
      for (const appointment of open) {
        await this.apply(m, appointment, 'cancel', 'system', null, {
          cancelReason: reason,
        });
      }
    };
    if (manager) return run(manager);
    await this.dataSource.transaction(run);
  }
}
