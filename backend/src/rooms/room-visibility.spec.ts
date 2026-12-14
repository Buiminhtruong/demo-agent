import { User } from '../users/user.entity';
import { Role } from '../users/role';
import { RoomPhoto } from './room-photo.entity';
import { Room } from './room.entity';
import { canViewRoom, isPubliclyVisible } from './room-visibility';

function user(id: number, role: Role, isLocked = false): User {
  return Object.assign(new User(), { id, role, isLocked });
}

function room(overrides: Partial<Room> = {}): Room {
  const owner = user(1, 'landlord');
  return Object.assign(new Room(), {
    id: 10,
    ownerId: owner.id,
    owner,
    status: 'available',
    hiddenByOwner: false,
    hiddenByAdmin: false,
    deletedAt: null,
    photos: [Object.assign(new RoomPhoto(), { id: 1, position: 0 })],
    ...overrides,
  });
}

describe('isPubliclyVisible', () => {
  it('phòng bình thường có ảnh → hiện', () => {
    expect(isPubliclyVisible(room())).toBe(true);
  });

  it('phòng đã cho thuê vẫn hiện công khai (chỉ tìm kiếm mới lọc available)', () => {
    expect(isPubliclyVisible(room({ status: 'rented' }))).toBe(true);
  });

  it.each([
    ['chủ ẩn', { hiddenByOwner: true }],
    ['admin ẩn', { hiddenByAdmin: true }],
    ['đã xoá', { deletedAt: new Date() }],
    ['không có ảnh', { photos: [] }],
    ['chủ bị khoá', { owner: user(1, 'landlord', true) }],
  ])('%s → không hiện', (_name, overrides) => {
    expect(isPubliclyVisible(room(overrides as Partial<Room>))).toBe(false);
  });
});

describe('canViewRoom', () => {
  const tenant = user(5, 'tenant');
  const admin = user(9, 'admin');
  const otherLandlord = user(2, 'landlord');
  const ownerViewer = user(1, 'landlord');

  it('phòng công khai: khách, tenant, chủ khác đều xem được', () => {
    expect(canViewRoom(room(), null, false)).toBe(true);
    expect(canViewRoom(room(), tenant, false)).toBe(true);
    expect(canViewRoom(room(), otherLandlord, false)).toBe(true);
  });

  it('phòng bị ẩn: khách/tenant/chủ khác không xem được', () => {
    const hidden = room({ hiddenByOwner: true });
    expect(canViewRoom(hidden, null, false)).toBe(false);
    expect(canViewRoom(hidden, tenant, false)).toBe(false);
    expect(canViewRoom(hidden, otherLandlord, false)).toBe(false);
  });

  it('phòng bị ẩn: chủ phòng và admin xem được', () => {
    const hidden = room({ hiddenByAdmin: true });
    expect(canViewRoom(hidden, ownerViewer, false)).toBe(true);
    expect(canViewRoom(hidden, admin, false)).toBe(true);
  });

  it('phòng bị ẩn: tenant có lịch hẹn với phòng xem được', () => {
    const hidden = room({ hiddenByAdmin: true });
    expect(canViewRoom(hidden, tenant, true)).toBe(true);
  });

  it('hasAppointment chỉ có tác dụng với tenant', () => {
    const hidden = room({ hiddenByOwner: true });
    expect(canViewRoom(hidden, null, true)).toBe(false);
    expect(canViewRoom(hidden, otherLandlord, true)).toBe(false);
  });

  it('chủ bị khoá hoặc không có ảnh: khách không xem được, chủ phòng/admin xem được', () => {
    for (const r of [room({ owner: user(1, 'landlord', true) }), room({ photos: [] })]) {
      expect(canViewRoom(r, null, false)).toBe(false);
      expect(canViewRoom(r, ownerViewer, false)).toBe(true);
      expect(canViewRoom(r, admin, false)).toBe(true);
    }
  });

  it('phòng đã xoá: không ai xem được, kể cả chủ phòng, admin, tenant có hẹn', () => {
    const deleted = room({ deletedAt: new Date() });
    expect(canViewRoom(deleted, null, false)).toBe(false);
    expect(canViewRoom(deleted, ownerViewer, false)).toBe(false);
    expect(canViewRoom(deleted, admin, false)).toBe(false);
    expect(canViewRoom(deleted, tenant, true)).toBe(false);
  });
});
