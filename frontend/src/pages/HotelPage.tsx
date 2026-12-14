import { HOTEL, formatNightPrice, telHref } from '../hotel';

// Trang giới thiệu tĩnh một khách sạn (#22220): không gọi API, không cần đăng nhập.
export default function HotelPage() {
  const tel = telHref(HOTEL.phone);

  return (
    <div className="hotel">
      <div className="hotel-hero">
        <div className="ph">[Ảnh lớn mặt tiền khách sạn]</div>
        <div className="hotel-hero-text">
          <h1>{HOTEL.name}</h1>
          <p>{HOTEL.tagline}</p>
          <div className="actions">
            <a className="btn" href={tel}>
              📞 Gọi đặt phòng
            </a>
            <a className="btn ghost" href="#loai-phong">
              Xem phòng & giá
            </a>
          </div>
        </div>
      </div>

      <section className="hotel-section hotel-intro">
        <div>
          <h2>Giới thiệu</h2>
          {HOTEL.intro.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <div className="hotel-facts">
          {HOTEL.facts.map((f) => (
            <div className="hotel-fact" key={f.label}>
              <b>{f.value}</b>
              {f.label}
            </div>
          ))}
        </div>
      </section>

      <section className="hotel-section">
        <h2>Tiện nghi</h2>
        <ul className="hotel-amenities" aria-label="Tiện nghi">
          {HOTEL.amenities.map((a) => (
            <li key={a.label}>
              <span aria-hidden="true">{a.icon}</span>
              {a.label}
            </li>
          ))}
        </ul>
      </section>

      <section className="hotel-section" id="loai-phong">
        <h2>Loại phòng & giá</h2>
        <ul className="hotel-rooms" aria-label="Loại phòng">
          {HOTEL.rooms.map((r) => (
            <li key={r.name}>
              <div className="ph">[Ảnh phòng]</div>
              <div className="hotel-room-body">
                <p className="hotel-room-name">{r.name}</p>
                <p className="note">{r.info}</p>
                <p className="price">{formatNightPrice(r.price)}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="hotel-section">
        <h2>Hình ảnh</h2>
        <div className="hotel-gallery">
          {Array.from({ length: HOTEL.galleryCount }, (_, i) => (
            <div className="ph" key={i}>
              [Ảnh]
            </div>
          ))}
        </div>
      </section>

      <section className="hotel-section hotel-contact">
        <div className="box">
          <h2>Liên hệ</h2>
          <p>
            📍 <span>{HOTEL.address}</span>
          </p>
          <p>
            📞 <span>{HOTEL.phone}</span>
          </p>
          <p>
            ✉️ <a href={`mailto:${HOTEL.email}`}>{HOTEL.email}</a>
          </p>
          <a className="btn" href={tel}>
            📞 Gọi đặt phòng
          </a>
        </div>
        <div className="ph hotel-map">[Bản đồ / ảnh vị trí]</div>
      </section>
    </div>
  );
}
