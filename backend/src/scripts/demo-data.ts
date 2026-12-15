import { AppointmentStatus } from '../appointments/appointment-state';
import {
  SLOT_FIRST_MINUTE,
  SLOT_LAST_MINUTE,
  SLOT_STEP_MINUTES,
  VN_OFFSET_MS,
} from '../common/vn-time';
import { Role } from '../users/role';

// DỮ LIỆU MẪU — không phải bí mật. Mật khẩu chung của mọi tài khoản mẫu, được ghi
// công khai trong README.md và knowledge/project-rules.md.
export const DEMO_PASSWORD = 'DemoPass@123';

export interface DemoUser {
  key: 'landlord1' | 'landlord2' | 'tenant1' | 'tenant2';
  email: string;
  fullName: string;
  phone: string;
  role: Role;
}

export const DEMO_USERS: DemoUser[] = [
  {
    key: 'landlord1',
    email: 'chutro1@example.com',
    fullName: 'Nguyễn Văn Hưng',
    phone: '0900000001',
    role: 'landlord',
  },
  {
    key: 'landlord2',
    email: 'chutro2@example.com',
    fullName: 'Trần Thị Lan',
    phone: '0900000002',
    role: 'landlord',
  },
  {
    key: 'tenant1',
    email: 'nguoithue1@example.com',
    fullName: 'Lê Minh Khoa',
    phone: '0900000011',
    role: 'tenant',
  },
  {
    key: 'tenant2',
    email: 'nguoithue2@example.com',
    fullName: 'Phạm Thu Hà',
    phone: '0900000012',
    role: 'tenant',
  },
];

export interface DemoRoom {
  key: string;
  owner: 'landlord1' | 'landlord2';
  title: string;
  description: string;
  price: number;
  area: number;
  provinceCode: string;
  districtCode: string;
  address: string;
  photo: string; // tên file trong demo-photos/
}

// Mã theo src/locations/data/vn-locations.json.
const HCM = '79';
const HN = '01';

// Tiêu đề bắt đầu bằng "[Mẫu]" để QC nhận ra phòng mẫu (test case ghi "[Mẫu] ...").
export const DEMO_ROOMS: DemoRoom[] = [
  {
    key: 'r1',
    owner: 'landlord1',
    title: '[Mẫu] Phòng trọ gần chợ Bến Thành',
    description: 'Phòng sạch sẽ, có cửa sổ, giờ giấc tự do. Dữ liệu mẫu.',
    price: 4500000,
    area: 25,
    provinceCode: HCM,
    districtCode: '760',
    address: '12 Lê Thị Riêng',
    photo: 'demo-room-1.png',
  },
  {
    key: 'r2',
    owner: 'landlord1',
    title: '[Mẫu] Phòng có gác lửng Bình Thạnh',
    description: 'Có gác lửng, máy lạnh, chỗ để xe. Dữ liệu mẫu.',
    price: 3800000,
    area: 22,
    provinceCode: HCM,
    districtCode: '765',
    address: '45 Nguyễn Gia Trí',
    photo: 'demo-room-2.png',
  },
  {
    key: 'r3',
    owner: 'landlord1',
    title: '[Mẫu] Studio đầy đủ nội thất Quận 3',
    description: 'Studio có bếp, tủ lạnh, máy giặt chung. Dữ liệu mẫu.',
    price: 6500000,
    area: 30,
    provinceCode: HCM,
    districtCode: '770',
    address: '88 Võ Văn Tần',
    photo: 'demo-room-3.png',
  },
  {
    key: 'r4',
    owner: 'landlord1',
    title: '[Mẫu] Phòng giá rẻ Gò Vấp',
    description: 'Phòng cho sinh viên, gần trường, an ninh tốt. Dữ liệu mẫu.',
    price: 2200000,
    area: 16,
    provinceCode: HCM,
    districtCode: '764',
    address: '7 Quang Trung',
    photo: 'demo-room-4.png',
  },
  {
    key: 'r5',
    owner: 'landlord1',
    title: '[Mẫu] Căn hộ mini Cầu Giấy',
    description: 'Căn hộ mini có ban công, gần công viên. Dữ liệu mẫu.',
    price: 5200000,
    area: 28,
    provinceCode: HN,
    districtCode: '005',
    address: '23 Trần Thái Tông',
    photo: 'demo-room-5.png',
  },
  {
    key: 'r6',
    owner: 'landlord2',
    title: '[Mẫu] Phòng thoáng Đống Đa',
    description: 'Phòng rộng, thoáng mát, gần các trường đại học. Dữ liệu mẫu.',
    price: 3200000,
    area: 20,
    provinceCode: HN,
    districtCode: '006',
    address: '56 Chùa Bộc',
    photo: 'demo-room-6.png',
  },
  {
    key: 'r7',
    owner: 'landlord2',
    title: '[Mẫu] Phòng khép kín Hai Bà Trưng',
    description: 'Khép kín, có chỗ nấu ăn riêng, ở được 2 người. Dữ liệu mẫu.',
    price: 4000000,
    area: 24,
    provinceCode: HN,
    districtCode: '007',
    address: '19 Bạch Mai',
    photo: 'demo-room-7.png',
  },
];

// Giờ hẹn ở ngày (giờ VN) cách hôm nay `dayOffset` ngày, lúc `hhmm` ("HH:mm").
// Chỉ nhận bước 30 phút trong 07:00–21:00 như API thật. Không phụ thuộc múi giờ máy.
export function vnSlot(now: Date, dayOffset: number, hhmm: string): Date {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Giờ không hợp lệ: ${hhmm}`);
  const minute = +m[1] * 60 + +m[2];
  if (
    minute < SLOT_FIRST_MINUTE ||
    minute > SLOT_LAST_MINUTE ||
    minute % SLOT_STEP_MINUTES !== 0
  ) {
    throw new Error(`Giờ hẹn phải từ 07:00 đến 21:00, cách 30 phút: ${hhmm}`);
  }
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const midnightVn = Date.UTC(
    vn.getUTCFullYear(),
    vn.getUTCMonth(),
    vn.getUTCDate() + dayOffset,
  );
  return new Date(midnightVn - VN_OFFSET_MS + minute * 60 * 1000);
}

export interface DemoAppointment {
  label: string;
  room: string;
  tenant: 'tenant1' | 'tenant2';
  scheduledAt: Date;
  proposedAt: Date | null;
  status: AppointmentStatus;
  message: string;
  declineReason: string | null;
  cancelReason: string | null;
}

// Lịch hẹn mẫu cho phòng của chủ trọ 1, đủ mọi trạng thái. Tất cả cách hôm nay
// ít nhất 1 ngày (tương lai hoặc quá khứ) nên luôn đúng dù chạy lúc mấy giờ.
// nguoithue1 có lịch; nguoithue2 để trống cho test case đặt lịch mới.
export function buildDemoAppointments(now: Date): DemoAppointment[] {
  return [
    {
      label: 'chờ (tương lai)',
      room: 'r1',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 2, '09:30'),
      proposedAt: null,
      status: 'pending',
      message: 'Mình muốn xem phòng vào buổi sáng.',
      declineReason: null,
      cancelReason: null,
    },
    {
      label: 'chờ (quá hạn)',
      room: 'r2',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, -1, '10:00'),
      proposedAt: null,
      status: 'pending',
      message: 'Mình có thể xem phòng sớm.',
      declineReason: null,
      cancelReason: null,
    },
    {
      label: 'chủ trọ đề xuất giờ khác',
      room: 'r3',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 3, '14:00'),
      proposedAt: vnSlot(now, 3, '16:00'),
      status: 'rescheduled',
      message: 'Chiều mình rảnh.',
      declineReason: null,
      cancelReason: null,
    },
    {
      label: 'đã đồng ý',
      room: 'r4',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 1, '10:00'),
      proposedAt: null,
      status: 'accepted',
      message: 'Mình đi cùng bạn.',
      declineReason: null,
      cancelReason: null,
    },
    {
      label: 'chờ, trùng giờ với lịch đã đồng ý',
      room: 'r5',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 1, '10:00'),
      proposedAt: null,
      status: 'pending',
      message: 'Mình xem được vào giờ này.',
      declineReason: null,
      cancelReason: null,
    },
    {
      label: 'đã từ chối',
      room: 'r1',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 4, '15:00'),
      proposedAt: null,
      status: 'declined',
      message: 'Cho mình xem phòng nhé.',
      declineReason: 'Phòng đã có người cọc',
      cancelReason: null,
    },
    {
      label: 'đã huỷ',
      room: 'r2',
      tenant: 'tenant1',
      scheduledAt: vnSlot(now, 5, '11:00'),
      proposedAt: null,
      status: 'cancelled',
      message: 'Mình xem thử nhé.',
      declineReason: null,
      cancelReason: 'Mình bận việc đột xuất',
    },
  ];
}
