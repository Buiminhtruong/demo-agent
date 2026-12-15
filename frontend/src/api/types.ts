export type Role = 'tenant' | 'landlord' | 'admin';

export interface PublicUser {
  id: number;
  email: string;
  fullName: string;
  phone: string;
  role: Role;
}

export interface AuthResponse {
  accessToken: string;
  user: PublicUser;
}

export interface Province {
  code: string;
  name: string;
}

export interface District {
  code: string;
  name: string;
  provinceCode: string;
}

export interface RoomPhoto {
  id: number;
  url: string;
}

export interface Room {
  id: number;
  title: string;
  description: string;
  price: number;
  area: number;
  provinceCode: string;
  provinceName: string;
  districtCode: string;
  districtName: string;
  address: string;
  status: 'available' | 'rented';
  hiddenByOwner: boolean;
  hiddenByAdmin: boolean;
  photos: RoomPhoto[];
  createdAt: string;
  pendingAppointmentCount?: number;
}

export interface RoomCardDto {
  id: number;
  title: string;
  price: number;
  area: number;
  districtName: string;
  provinceName: string;
  coverUrl: string | null;
}

export interface RoomSearchResult {
  items: RoomCardDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RoomDetail {
  id: number;
  title: string;
  description: string;
  price: number;
  area: number;
  provinceCode: string;
  provinceName: string;
  districtCode: string;
  districtName: string;
  address: string;
  status: 'available' | 'rented';
  photos: RoomPhoto[];
  createdAt: string;
  ownerName: string;
  canBook: boolean;
}

export type AppointmentStatus = 'pending' | 'accepted' | 'declined' | 'rescheduled' | 'cancelled';

export interface AppointmentRoom {
  id: number;
  title: string;
  coverUrl: string | null;
}

/** Lịch hẹn nhìn từ phía người thuê (GET /api/my/appointments). `landlord.phone` chỉ có khi accepted. */
export interface TenantAppointment {
  id: number;
  room: AppointmentRoom;
  scheduledAt: string;
  proposedAt: string | null;
  status: AppointmentStatus;
  isOverdue: boolean;
  declineReason: string | null;
  cancelReason: string | null;
  landlord: { fullName: string; phone?: string };
}

/** Lịch hẹn nhìn từ phía chủ trọ (GET /api/landlord/appointments). */
export interface LandlordAppointment {
  id: number;
  room: AppointmentRoom;
  tenant: { fullName: string; phone: string };
  scheduledAt: string;
  proposedAt: string | null;
  message: string;
  status: AppointmentStatus;
  isOverdue: boolean;
  overlapsAccepted: boolean;
}

export type LandlordTab = 'pending' | 'accepted' | 'closed';

export interface AcceptAppointmentResult {
  appointment: LandlordAppointment;
  overlapWarning: boolean;
}

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  role: 'tenant' | 'landlord';
}
