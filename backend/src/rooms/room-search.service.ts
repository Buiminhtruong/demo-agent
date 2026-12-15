import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AppointmentLifecycleService } from '../appointments/appointment-lifecycle.service';
import { District } from '../locations/district.entity';
import { Province } from '../locations/province.entity';
import { User } from '../users/user.entity';
import {
  escapeLike,
  RoomCardDto,
  RoomDetailDto,
  SEARCH_MESSAGES,
  SEARCH_PAGE_SIZE,
  SearchRoomsQuery,
  SearchRoomsResult,
  SearchSort,
} from './dto/search-rooms.dto';
import { ROOM_NOT_FOUND, toRoomDto } from './my-rooms.service';
import { RoomPhoto } from './room-photo.entity';
import { Room } from './room.entity';
import {
  canViewRoom,
  isPubliclyVisible,
  publicVisibleWhere,
} from './room-visibility';

// Cùng giá trị thì id lớn (đăng sau) đứng trước.
const ORDER: Record<SearchSort, [string, 'ASC' | 'DESC']> = {
  newest: ['room.createdAt', 'DESC'],
  price_asc: ['room.price', 'ASC'],
  price_desc: ['room.price', 'DESC'],
};

@Injectable()
export class RoomSearchService {
  constructor(
    @InjectRepository(Room) private readonly rooms: Repository<Room>,
    @InjectRepository(RoomPhoto)
    private readonly photos: Repository<RoomPhoto>,
    @InjectRepository(Province)
    private readonly provinces: Repository<Province>,
    @InjectRepository(District)
    private readonly districts: Repository<District>,
    private readonly appointments: AppointmentLifecycleService,
  ) {}

  async search(query: SearchRoomsQuery): Promise<SearchRoomsResult> {
    await this.assertLocation(query.provinceCode, query.districtCode);

    const qb = this.rooms
      .createQueryBuilder('room')
      .innerJoinAndSelect('room.province', 'province')
      .innerJoinAndSelect('room.district', 'district');
    publicVisibleWhere(qb, 'room').andWhere('room.status = :status', {
      status: 'available',
    });

    if (query.provinceCode !== undefined) {
      qb.andWhere('room.provinceCode = :provinceCode', {
        provinceCode: query.provinceCode,
      });
    }
    if (query.districtCode !== undefined) {
      qb.andWhere('room.districtCode = :districtCode', {
        districtCode: query.districtCode,
      });
    }
    if (query.priceMin !== undefined) {
      qb.andWhere('room.price >= :priceMin', { priceMin: query.priceMin });
    }
    if (query.priceMax !== undefined) {
      qb.andWhere('room.price <= :priceMax', { priceMax: query.priceMax });
    }
    if (query.areaMin !== undefined) {
      qb.andWhere('room.area >= :areaMin', { areaMin: query.areaMin });
    }
    if (query.areaMax !== undefined) {
      qb.andWhere('room.area <= :areaMax', { areaMax: query.areaMax });
    }
    if (query.q !== undefined) {
      qb.andWhere(
        `(room.title ILIKE :q ESCAPE '\\' OR room.description ILIKE :q ESCAPE '\\' OR room.address ILIKE :q ESCAPE '\\')`,
        { q: `%${escapeLike(query.q)}%` },
      );
    }

    const [column, direction] = ORDER[query.sort];
    qb.orderBy(column, direction)
      .addOrderBy('room.id', 'DESC')
      // Chỉ nối quan hệ nhiều-một nên offset/limit không làm lệch số dòng.
      .offset((query.page - 1) * SEARCH_PAGE_SIZE)
      .limit(SEARCH_PAGE_SIZE);

    const [rooms, total] = await qb.getManyAndCount();
    const covers = await this.coverFilenames(rooms.map((r) => r.id));
    const items: RoomCardDto[] = rooms.map((room) => {
      const cover = covers.get(room.id);
      return {
        id: room.id,
        title: room.title,
        price: room.price,
        area: room.area,
        districtName: room.district.name,
        provinceName: room.province.name,
        coverUrl: cover ? `/uploads/${cover}` : null,
      };
    });
    return { items, total, page: query.page, pageSize: SEARCH_PAGE_SIZE };
  }

  async detail(roomId: number, viewer: User | null): Promise<RoomDetailDto> {
    const room = await this.rooms.findOne({
      where: { id: roomId },
      relations: { province: true, district: true, photos: true, owner: true },
    });
    if (!room || !canViewRoom(room, viewer, await this.hasAppointment(viewer, room))) {
      throw new NotFoundException(ROOM_NOT_FOUND);
    }

    // Không trả hiddenBy*, owner, ownerId (và không bao giờ có số điện thoại/email).
    const { hiddenByOwner: _o, hiddenByAdmin: _a, ...publicFields } =
      toRoomDto(room);
    return {
      ...publicFields,
      ownerName: room.owner.fullName,
      canBook:
        isPubliclyVisible(room) &&
        room.status === 'available' &&
        viewer?.role === 'tenant',
    };
  }

  // Nơi duy nhất xác định "tenant đang có lịch hẹn mở với phòng" (spec mục 8).
  // Chỉ truy vấn khi kết quả có thể đổi quyết định: phòng chưa xoá, không công
  // khai và người xem là tenant — tránh thêm một lần gọi DB cho mỗi lượt xem
  // phòng công khai.
  private async hasAppointment(viewer: User | null, room: Room): Promise<boolean> {
    if (viewer?.role !== 'tenant' || room.deletedAt || isPubliclyVisible(room)) {
      return false;
    }
    return this.appointments.tenantHasOpenAppointment(viewer.id, room.id);
  }

  // Ảnh đại diện = ảnh có position nhỏ nhất của mỗi phòng.
  private async coverFilenames(roomIds: number[]): Promise<Map<number, string>> {
    if (roomIds.length === 0) return new Map();
    const photos = await this.photos
      .createQueryBuilder('photo')
      .distinctOn(['photo.roomId'])
      .where({ roomId: In(roomIds) })
      .orderBy('photo.roomId')
      .addOrderBy('photo.position')
      .addOrderBy('photo.id')
      .getMany();
    return new Map(photos.map((p) => [p.roomId, p.filename]));
  }

  private async assertLocation(
    provinceCode: string | undefined,
    districtCode: string | undefined,
  ): Promise<void> {
    if (provinceCode === undefined) return;
    const province = await this.provinces.findOneBy({ code: provinceCode });
    if (!province) throw new BadRequestException(SEARCH_MESSAGES.province);
    if (districtCode === undefined) return;
    const district = await this.districts.findOneBy({ code: districtCode });
    if (!district || district.provinceCode !== provinceCode) {
      throw new BadRequestException(SEARCH_MESSAGES.district);
    }
  }
}
