import { SelectQueryBuilder } from 'typeorm';
import { User } from '../users/user.entity';
import { RoomPhoto } from './room-photo.entity';
import { Room } from './room.entity';

// Điều kiện "phòng hiện công khai" — MỘT bảng duy nhất, dùng cho cả kiểm tra
// trong bộ nhớ (isPubliclyVisible) lẫn truy vấn SQL (publicVisibleWhere), để mọi
// API công khai (tìm kiếm, chi tiết, trang chủ) luôn cùng một điều kiện.
// Trạng thái còn trống/đã cho thuê KHÔNG nằm ở đây: tìm kiếm tự lọc `available`,
// còn trang chi tiết vẫn mở được phòng đã cho thuê.
interface PublicRule {
  // Cần room.owner và room.photos đã nạp.
  check: (room: Room) => boolean;
  sql: (qb: SelectQueryBuilder<Room>, alias: string) => string;
}

const tableOf = (qb: SelectQueryBuilder<Room>, entity: typeof User | typeof RoomPhoto) =>
  qb.connection.getMetadata(entity).tableName;

const PUBLIC_RULES: PublicRule[] = [
  {
    check: (room) => room.deletedAt === null || room.deletedAt === undefined,
    sql: (_qb, a) => `"${a}"."deletedAt" IS NULL`,
  },
  {
    check: (room) => !room.hiddenByOwner,
    sql: (_qb, a) => `"${a}"."hiddenByOwner" = false`,
  },
  {
    check: (room) => !room.hiddenByAdmin,
    sql: (_qb, a) => `"${a}"."hiddenByAdmin" = false`,
  },
  {
    check: (room) => !!room.owner && !room.owner.isLocked,
    sql: (qb, a) =>
      `EXISTS (SELECT 1 FROM "${tableOf(qb, User)}" "pv_owner" WHERE "pv_owner"."id" = "${a}"."ownerId" AND "pv_owner"."isLocked" = false)`,
  },
  {
    check: (room) => (room.photos?.length ?? 0) > 0,
    sql: (qb, a) =>
      `EXISTS (SELECT 1 FROM "${tableOf(qb, RoomPhoto)}" "pv_photo" WHERE "pv_photo"."roomId" = "${a}"."id")`,
  },
];

export function isPubliclyVisible(room: Room): boolean {
  return PUBLIC_RULES.every((rule) => rule.check(room));
}

export function publicVisibleWhere(
  qb: SelectQueryBuilder<Room>,
  alias = 'room',
): SelectQueryBuilder<Room> {
  for (const rule of PUBLIC_RULES) qb.andWhere(rule.sql(qb, alias));
  return qb;
}

// Xem trang chi tiết: phòng công khai; hoặc (phòng chưa xoá) viewer là chủ
// phòng, admin, hoặc tenant có lịch hẹn với phòng.
export function canViewRoom(
  room: Room,
  viewer: User | null,
  hasAppointment: boolean,
): boolean {
  if (room.deletedAt) return false;
  if (isPubliclyVisible(room)) return true;
  if (!viewer) return false;
  if (viewer.role === 'admin') return true;
  if (viewer.id === room.ownerId) return true;
  return viewer.role === 'tenant' && hasAppointment;
}
