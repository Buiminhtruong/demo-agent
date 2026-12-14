import { Link } from 'react-router-dom';
import type { RoomCardDto } from '../api/types';
import { formatPrice } from '../rooms';

export default function RoomCard({ room }: { room: RoomCardDto }) {
  return (
    <li className="search-card">
      <Link to={`/phong/${room.id}`} aria-label={room.title}>
        {room.coverUrl ? (
          <img className="search-thumb" src={room.coverUrl} alt="" loading="lazy" />
        ) : (
          <div className="search-thumb ph">Chưa có ảnh</div>
        )}
        <div className="search-card-body">
          <h2>{room.title}</h2>
          <p className="price">{formatPrice(room.price)}</p>
          <p className="note">
            {room.area} m² · {room.districtName}, {room.provinceName}
          </p>
        </div>
      </Link>
    </li>
  );
}
