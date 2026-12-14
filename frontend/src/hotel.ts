// Nội dung trang giới thiệu khách sạn (#22220). Đây là NỘI DUNG MẪU: tên, giá, địa chỉ, số điện
// thoại, email đều chưa phải thật — thay ở file này khi có nội dung thật.

export interface HotelRoomType {
  name: string;
  info: string;
  /** Giá một đêm, số nguyên VND. */
  price: number;
}

export interface HotelAmenity {
  icon: string;
  label: string;
}

export const HOTEL = {
  name: 'Khách sạn Hoa Sen',
  tagline: 'Nghỉ dưỡng yên tĩnh giữa trung tâm, cách hồ 5 phút đi bộ',
  intro: [
    'Khách sạn Hoa Sen có 40 phòng, thiết kế hiện đại, phù hợp khách công tác và gia đình.',
    'Lễ tân 24/7, nhận phòng từ 14:00, trả phòng trước 12:00.',
  ],
  facts: [
    { value: '40', label: 'phòng' },
    { value: '4.6/5', label: 'khách đánh giá' },
    { value: '14:00', label: 'nhận phòng' },
    { value: '12:00', label: 'trả phòng' },
  ],
  amenities: [
    { icon: '📶', label: 'Wi-Fi miễn phí' },
    { icon: '🍳', label: 'Bữa sáng' },
    { icon: '🅿️', label: 'Chỗ đỗ xe' },
    { icon: '❄️', label: 'Điều hoà' },
    { icon: '🏊', label: 'Hồ bơi' },
    { icon: '🧺', label: 'Giặt ủi' },
    { icon: '🚕', label: 'Đưa đón sân bay' },
    { icon: '🛎️', label: 'Lễ tân 24/7' },
  ] as HotelAmenity[],
  rooms: [
    { name: 'Phòng Tiêu chuẩn', info: '20 m² · 1 giường đôi · 2 khách', price: 650000 },
    { name: 'Phòng Deluxe', info: '28 m² · 2 giường đơn · ban công', price: 900000 },
    { name: 'Phòng Gia đình', info: '40 m² · 2 giường đôi · 4 khách', price: 1400000 },
  ] as HotelRoomType[],
  /** Số ô ảnh trong phần Hình ảnh (chưa có ảnh thật, hiện ô giữ chỗ). */
  galleryCount: 4,
  address: '12 Đường Hoa Sen, Quận 1',
  phone: '0900 000 000',
  email: 'lienhe@vidu.vn',
};

export function formatNightPrice(price: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(price)} đ/đêm`;
}

/** Link gọi điện: bỏ mọi ký tự trừ chữ số và dấu + ở đầu. */
export function telHref(phone: string): string {
  const trimmed = phone.trim();
  const plus = trimmed.startsWith('+') ? '+' : '';
  return `tel:${plus}${trimmed.replace(/\D/g, '')}`;
}
