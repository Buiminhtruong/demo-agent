import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import { MAX_DAYS_AHEAD, addDays, toVnIso, todayVn } from '../appointments';
import { errorText } from '../rooms';
import SlotPicker from './SlotPicker';

export const DUPLICATE_OPEN_TEXT = 'Bạn đã có lịch hẹn đang mở với phòng này';
const MESSAGE_MAX = 500;

export default function BookingForm({ roomId, defaultPhone }: { roomId: number; defaultPhone: string }) {
  const [date, setDate] = useState(() => todayVn());
  const [time, setTime] = useState('');
  const [phone, setPhone] = useState(defaultPhone);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const today = todayVn();
  const maxDate = addDays(today, MAX_DAYS_AHEAD);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const phoneTrim = phone.trim();
    if (!date) return setError('Vui lòng chọn ngày');
    if (date < today || date > maxDate) return setError(`Chỉ hẹn được từ hôm nay đến ${MAX_DAYS_AHEAD} ngày sau`);
    if (!time) return setError('Vui lòng chọn giờ hẹn');
    if (!phoneTrim) return setError('Vui lòng nhập số điện thoại');
    if (!/^\d{9,11}$/.test(phoneTrim)) return setError('Số điện thoại phải gồm 9–11 chữ số');
    if (message.trim().length > MESSAGE_MAX) return setError(`Lời nhắn tối đa ${MESSAGE_MAX} ký tự`);

    setError('');
    setBusy(true);
    try {
      await api('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({ roomId, scheduledAt: toVnIso(date, time), contactPhone: phoneTrim, message: message.trim() }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? DUPLICATE_OPEN_TEXT : errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p className="success" role="status">
        Đã gửi đề xuất, theo dõi ở <Link to="/lich-hen">Lịch hẹn của tôi</Link>
      </p>
    );
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <SlotPicker
        idPrefix="booking"
        value={{ date, time }}
        onChange={(v) => {
          setDate(v.date);
          setTime(v.time);
        }}
      />
      <div className="field">
        <label htmlFor="booking-phone">Số điện thoại của bạn</label>
        <input id="booking-phone" type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="booking-message">Lời nhắn cho chủ trọ</label>
        <textarea id="booking-message" rows={3} maxLength={MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <button type="submit" className="btn" disabled={busy}>
        Gửi đề xuất lịch
      </button>
      <p className="note">
        Giờ hẹn 7:00–21:00 (giờ Việt Nam). Chủ trọ sẽ Đồng ý, Từ chối hoặc đề xuất giờ khác — theo dõi ở "Lịch hẹn của tôi".
      </p>
    </form>
  );
}
