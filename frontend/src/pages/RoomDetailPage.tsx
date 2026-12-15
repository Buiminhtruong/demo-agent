import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { RoomDetail } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import BookingForm from '../components/BookingForm';
import { errorText, formatPrice } from '../rooms';

// Key theo id: sang phòng khác thì dựng lại từ đầu, không giữ ảnh/dữ liệu của phòng trước.
export default function RoomDetailPage() {
  const { id = '' } = useParams();
  return <RoomDetailView key={id} id={id} />;
}

function RoomDetailView({ id }: { id: string }) {
  const { user, loading: authLoading } = useAuth();
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [photoIndex, setPhotoIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}`)
      .then((r) => {
        if (cancelled) return;
        setRoom(r);
        setError('');
      })
      .catch((err) => {
        if (cancelled) return;
        setRoom(null);
        setError(errorText(err));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) return <p className="wrap">Đang tải...</p>;
  if (!room) {
    return (
      <div className="wrap">
        <div className="error" role="alert">
          {error || 'Không tìm thấy phòng'}
        </div>
        <p>
          <Link to="/tim-phong">← Về trang tìm phòng</Link>
        </p>
      </div>
    );
  }

  const main = room.photos[photoIndex] ?? room.photos[0];
  const rented = room.status === 'rented';

  return (
    <div className="wrap room-detail">
      <p>
        <Link to="/tim-phong">← Về trang tìm phòng</Link>
      </p>
      <div className="detail-grid">
        <section className="detail-gallery">
          {main ? <img className="detail-main" src={main.url} alt="Ảnh phòng" /> : <div className="detail-main ph">Chưa có ảnh</div>}
          {room.photos.length > 1 && (
            <div className="detail-thumbs">
              {room.photos.map((p, i) => (
                <button key={p.id} type="button" aria-label={`Xem ảnh ${i + 1}`} aria-pressed={i === photoIndex} onClick={() => setPhotoIndex(i)}>
                  <img src={p.url} alt="" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detail-info">
          <h1>{room.title}</h1>
          <div className="badges">
            <span className={`badge ${rented ? 'muted' : 'ok'}`}>{rented ? 'Đã cho thuê' : 'Còn trống'}</span>
          </div>
          <p className="price detail-price">{formatPrice(room.price)}</p>
          <p>Diện tích: {room.area} m²</p>
          <p>
            {room.address}, {room.districtName}, {room.provinceName}
          </p>
          <h2>Mô tả</h2>
          <p className="detail-desc">{room.description}</p>
          <p className="note">
            Chủ trọ: {room.ownerName} · Số điện thoại hiện sau khi chủ trọ đồng ý lịch hẹn
          </p>

          {!authLoading && ((!user && room.status === 'available') || (user?.role === 'tenant' && room.canBook)) && (
            <div className="box booking-box">
              <h2>Hẹn xem phòng</h2>
              {!user && (
                <Link className="btn" to={`/dang-nhap?next=/phong/${room.id}`}>
                  Đăng nhập để hẹn xem
                </Link>
              )}
              {user && (
                <div data-testid="booking-slot">
                  <BookingForm roomId={room.id} defaultPhone={user.phone} />
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
