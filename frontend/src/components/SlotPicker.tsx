import { MAX_DAYS_AHEAD, addDays, slotsFor, todayVn } from '../appointments';

export interface SlotValue {
  date: string;
  time: string;
}

/** Chọn ngày (hôm nay đến +60 ngày) và giờ (07:00–21:00, bước 30 phút; hôm nay bỏ giờ đã qua). Dùng chung cho đặt lịch và đề xuất giờ khác. */
export default function SlotPicker({ idPrefix, value, onChange }: { idPrefix: string; value: SlotValue; onChange: (v: SlotValue) => void }) {
  const today = todayVn();
  const maxDate = addDays(today, MAX_DAYS_AHEAD);
  const slots = value.date ? slotsFor(value.date) : [];

  function onDateChange(date: string) {
    // Giờ đang chọn mà ngày mới không còn thì bỏ chọn.
    const keep = date && slotsFor(date).includes(value.time);
    onChange({ date, time: keep ? value.time : '' });
  }

  return (
    <div className="row2">
      <div className="field">
        <label htmlFor={`${idPrefix}-date`}>Ngày</label>
        <input id={`${idPrefix}-date`} type="date" value={value.date} min={today} max={maxDate} onChange={(e) => onDateChange(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-time`}>Giờ</label>
        <select id={`${idPrefix}-time`} value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })}>
          <option value="">{slots.length ? 'Chọn giờ' : 'Hết giờ hẹn hôm nay'}</option>
          {slots.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
