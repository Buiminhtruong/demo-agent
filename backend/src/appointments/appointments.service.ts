import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import { Clock } from '../common/clock';
import { isValidSlot, parseIsoDateTime, SLOT_MESSAGE } from '../common/vn-time';
import { RoomPhoto } from '../rooms/room-photo.entity';
import { Room } from '../rooms/room.entity';
import { isPubliclyVisible } from '../rooms/room-visibility';
import { APPOINTMENT_NOT_FOUND } from './appointment-id.pipe';
import { AppointmentLifecycleService } from './appointment-lifecycle.service';
import {
  Action,
  BLOCKED_WHEN_OVERDUE,
  isOverdue,
  OPEN_STATUSES,
  OVERDUE_MESSAGE,
  transition,
} from './appointment-state';
import { Appointment } from './appointment.entity';
import {
  AcceptAppointmentResult,
  CreateAppointmentDto,
  LANDLORD_TABS,
  LandlordAppointmentDto,
  LandlordTab,
  TAB_STATUSES,
  TenantAppointmentDto,
} from './dto/appointment.dto';

export const ROOM_NOT_BOOKABLE = 'Phòng này hiện không nhận lịch hẹn';
export const DUPLICATE_OPEN = 'Bạn đã có lịch hẹn đang mở với phòng này';
export const TAB_INVALID = 'Tab không hợp lệ';

const UNIQUE_VIOLATION = '23505';
const OPEN_INDEX = 'UQ_appointment_open_per_tenant_room';

type TenantAction = Extract<Action, 'cancel' | 'acceptReschedule' | 'declineReschedule'>;

@Injectable()
export class AppointmentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly lifecycle: AppointmentLifecycleService,
    private readonly clock: Clock,
  ) {}

  // ---------- Người thuê ----------

  async create(tenantId: number, dto: CreateAppointmentDto): Promise<TenantAppointmentDto> {
    const scheduledAt = this.parseSlot(dto.scheduledAt);
    const id = await this.dataSource.transaction(async (m) => {
      // FOR SHARE dòng phòng: xoá mềm phòng (UPDATE) phải chờ lịch này commit
      // rồi mới huỷ lịch mở, nên không lọt lịch mở trên phòng vừa xoá.
      const locked = await m
        .getRepository(Room)
        .createQueryBuilder('room')
        .setLock('pessimistic_read')
        .where('room.id = :id', { id: dto.roomId })
        .getOne();
      const room = locked
        ? await m.getRepository(Room).findOne({
            where: { id: locked.id },
            relations: { owner: true, photos: true },
          })
        : null;
      if (!room || !isPubliclyVisible(room) || room.status !== 'available') {
        throw new BadRequestException(ROOM_NOT_BOOKABLE);
      }

      const repo = m.getRepository(Appointment);
      if (await repo.existsBy({ tenantId, roomId: room.id, status: In(OPEN_STATUSES) })) {
        throw new ConflictException(DUPLICATE_OPEN);
      }
      let saved: Appointment;
      try {
        saved = await repo.save(
          repo.create({
            roomId: room.id,
            tenantId,
            scheduledAt,
            contactPhone: dto.contactPhone,
            message: dto.message ?? '',
            status: 'pending',
          }),
        );
      } catch (err) {
        // Hai lần gửi cùng lúc: chỉ mục duy nhất trên lịch mở chặn lần sau.
        if (isUniqueViolation(err, OPEN_INDEX)) {
          throw new ConflictException(DUPLICATE_OPEN);
        }
        throw err;
      }
      await this.lifecycle.recordEvent(m, saved.id, null, 'pending', tenantId);
      return saved.id;
    });
    return this.tenantDto(id);
  }

  async listForTenant(tenantId: number): Promise<TenantAppointmentDto[]> {
    const items = await this.dataSource.getRepository(Appointment).find({
      where: { tenantId },
      relations: { room: { owner: true } },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const covers = await this.coverUrls(items.map((a) => a.roomId));
    const now = this.clock.now();
    return items.map((a) => toTenantDto(a, covers, now));
  }

  async tenantAction(
    tenantId: number,
    appointmentId: number,
    action: TenantAction,
  ): Promise<TenantAppointmentDto> {
    await this.dataSource.transaction(async (m) => {
      const a = await this.lockAppointment(m, appointmentId);
      if (!a || a.tenantId !== tenantId) {
        throw new NotFoundException(APPOINTMENT_NOT_FOUND);
      }
      const changes: Partial<Appointment> = {};
      if (action === 'acceptReschedule') {
        changes.scheduledAt = a.proposedAt ?? a.scheduledAt;
        changes.proposedAt = null;
      }
      await this.applyChecked(m, a, action, 'tenant', tenantId, changes);
    });
    return this.tenantDto(appointmentId);
  }

  // ---------- Chủ trọ ----------

  async listForLandlord(landlordId: number, tab: unknown): Promise<LandlordAppointmentDto[]> {
    const t = parseTab(tab);
    const items = await this.landlordQuery(this.dataSource.manager, landlordId)
      .andWhere('a.status IN (:...statuses)', { statuses: TAB_STATUSES[t] })
      .orderBy('a.createdAt', 'DESC')
      .addOrderBy('a.id', 'DESC')
      .getMany();
    return this.toLandlordDtos(landlordId, items);
  }

  async pendingCount(landlordId: number): Promise<{ count: number }> {
    const count = await this.landlordQuery(this.dataSource.manager, landlordId)
      .andWhere('a.status = :status', { status: 'pending' })
      .andWhere('a.scheduledAt > :now', { now: this.clock.now() })
      .getCount();
    return { count };
  }

  async accept(landlordId: number, appointmentId: number): Promise<AcceptAppointmentResult> {
    await this.landlordAction(landlordId, appointmentId, 'accept', {});
    const appointment = await this.landlordDto(landlordId, appointmentId);
    return { appointment, overlapWarning: appointment.overlapsAccepted };
  }

  async decline(
    landlordId: number,
    appointmentId: number,
    reason: string | undefined,
  ): Promise<LandlordAppointmentDto> {
    await this.landlordAction(landlordId, appointmentId, 'decline', {
      declineReason: reason ? reason : null,
    });
    return this.landlordDto(landlordId, appointmentId);
  }

  async reschedule(
    landlordId: number,
    appointmentId: number,
    proposedAt: unknown,
  ): Promise<LandlordAppointmentDto> {
    const at = this.parseSlot(proposedAt);
    await this.landlordAction(landlordId, appointmentId, 'reschedule', { proposedAt: at });
    return this.landlordDto(landlordId, appointmentId);
  }

  // ---------- Nội bộ ----------

  private parseSlot(value: unknown): Date {
    const at = parseIsoDateTime(value);
    if (!at || !isValidSlot(at, this.clock.now())) {
      throw new BadRequestException(SLOT_MESSAGE);
    }
    return at;
  }

  private async landlordAction(
    landlordId: number,
    appointmentId: number,
    action: Extract<Action, 'accept' | 'decline' | 'reschedule'>,
    changes: Partial<Appointment>,
  ): Promise<void> {
    await this.dataSource.transaction(async (m) => {
      const a = await this.lockAppointment(m, appointmentId);
      const room = a ? await m.getRepository(Room).findOneBy({ id: a.roomId }) : null;
      // Phòng của người khác hoặc đã xoá: không phân biệt với không tồn tại.
      if (!a || !room || room.ownerId !== landlordId || room.deletedAt) {
        throw new NotFoundException(APPOINTMENT_NOT_FOUND);
      }
      await this.applyChecked(m, a, action, 'landlord', landlordId, changes);
    });
  }

  // Kiểm bước hợp lệ (409) rồi quá hạn (409 "Lịch hẹn đã quá hạn"), rồi ghi.
  private async applyChecked(
    m: EntityManager,
    a: Appointment,
    action: Action,
    actor: 'tenant' | 'landlord',
    actorId: number,
    changes: Partial<Appointment>,
  ): Promise<void> {
    transition(a, action, actor);
    if (BLOCKED_WHEN_OVERDUE.includes(action) && isOverdue(a, this.clock.now())) {
      throw new ConflictException(OVERDUE_MESSAGE);
    }
    await this.lifecycle.apply(m, a, action, actor, actorId, changes);
  }

  // Khoá dòng lịch hẹn (FOR UPDATE): hai thao tác cùng lúc chạy lần lượt, lần
  // sau đọc trạng thái mới và bị 409.
  private lockAppointment(m: EntityManager, id: number): Promise<Appointment | null> {
    return m
      .getRepository(Appointment)
      .createQueryBuilder('a')
      .setLock('pessimistic_write')
      .where('a.id = :id', { id })
      .getOne();
  }

  // Lịch của các phòng (chưa xoá) thuộc chủ trọ.
  private landlordQuery(m: EntityManager, landlordId: number) {
    return m
      .getRepository(Appointment)
      .createQueryBuilder('a')
      .innerJoinAndSelect('a.room', 'room')
      .innerJoinAndSelect('a.tenant', 'tenant')
      .where('room.ownerId = :landlordId', { landlordId })
      .andWhere('room.deletedAt IS NULL');
  }

  private async tenantDto(id: number): Promise<TenantAppointmentDto> {
    const a = await this.dataSource.getRepository(Appointment).findOneOrFail({
      where: { id },
      relations: { room: { owner: true } },
    });
    const covers = await this.coverUrls([a.roomId]);
    return toTenantDto(a, covers, this.clock.now());
  }

  private async landlordDto(landlordId: number, id: number): Promise<LandlordAppointmentDto> {
    const a = await this.landlordQuery(this.dataSource.manager, landlordId)
      .andWhere('a.id = :id', { id })
      .getOneOrFail();
    const [dto] = await this.toLandlordDtos(landlordId, [a]);
    return dto;
  }

  private async toLandlordDtos(
    landlordId: number,
    items: Appointment[],
  ): Promise<LandlordAppointmentDto[]> {
    if (items.length === 0) return [];
    const covers = await this.coverUrls(items.map((a) => a.roomId));
    // Lịch đã đồng ý của chủ trọ theo thời điểm → để biết trùng giờ.
    const accepted = await this.landlordQuery(this.dataSource.manager, landlordId)
      .andWhere('a.status = :status', { status: 'accepted' })
      .andWhere('a.scheduledAt IN (:...times)', {
        times: items.map((a) => a.scheduledAt),
      })
      .getMany();
    const acceptedAt = new Map<number, number[]>();
    for (const a of accepted) {
      const key = a.scheduledAt.getTime();
      acceptedAt.set(key, [...(acceptedAt.get(key) ?? []), a.id]);
    }
    const now = this.clock.now();
    return items.map((a) => ({
      id: a.id,
      room: roomDto(a, covers),
      tenant: { fullName: a.tenant.fullName, phone: a.contactPhone },
      scheduledAt: a.scheduledAt,
      proposedAt: a.proposedAt,
      message: a.message,
      status: a.status,
      isOverdue: isOverdue(a, now),
      overlapsAccepted: (acceptedAt.get(a.scheduledAt.getTime()) ?? []).some(
        (otherId) => otherId !== a.id,
      ),
    }));
  }

  // Ảnh đại diện (position nhỏ nhất) của mỗi phòng.
  private async coverUrls(roomIds: number[]): Promise<Map<number, string>> {
    if (roomIds.length === 0) return new Map();
    const photos = await this.dataSource
      .getRepository(RoomPhoto)
      .createQueryBuilder('photo')
      .distinctOn(['photo.roomId'])
      .where({ roomId: In([...new Set(roomIds)]) })
      .orderBy('photo.roomId')
      .addOrderBy('photo.position')
      .addOrderBy('photo.id')
      .getMany();
    return new Map(photos.map((p) => [p.roomId, `/uploads/${p.filename}`]));
  }
}

function parseTab(tab: unknown): LandlordTab {
  if (tab === undefined) return 'pending';
  if (typeof tab === 'string' && (LANDLORD_TABS as readonly string[]).includes(tab)) {
    return tab as LandlordTab;
  }
  throw new BadRequestException(TAB_INVALID);
}

function roomDto(a: Appointment, covers: Map<number, string>) {
  return { id: a.room.id, title: a.room.title, coverUrl: covers.get(a.roomId) ?? null };
}

function toTenantDto(
  a: Appointment,
  covers: Map<number, string>,
  now: Date,
): TenantAppointmentDto {
  // Số chủ trọ CHỈ trả khi chủ trọ đã đồng ý.
  const landlord: TenantAppointmentDto['landlord'] = { fullName: a.room.owner.fullName };
  if (a.status === 'accepted') landlord.phone = a.room.owner.phone;
  return {
    id: a.id,
    room: roomDto(a, covers),
    scheduledAt: a.scheduledAt,
    proposedAt: a.proposedAt,
    status: a.status,
    isOverdue: isOverdue(a, now),
    declineReason: a.declineReason,
    cancelReason: a.cancelReason,
    landlord,
  };
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driverError = err.driverError as { code?: string; constraint?: string };
  return driverError?.code === UNIQUE_VIOLATION && driverError.constraint === constraint;
}
