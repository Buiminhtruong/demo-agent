import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { AcceptAppointmentResult, LandlordAppointment, LandlordTab } from '../api/types';
import { formatVnDateTime, todayVn, toVnIso } from '../appointments';
import SlotPicker, { type SlotValue } from '../components/SlotPicker';
import StatusBadge from '../components/StatusBadge';
import { fetchPendingCount, notifyPendingChanged } from '../pendingCount';
import { errorText } from '../rooms';

const REASON_MAX = 200;
export const OVERLAP_LINE = '⚠️ Trùng giờ với một lịch bạn đã đồng ý';
export const OVERLAP_NOTICE = 'Đã đồng ý. Lưu ý: Lịch này trùng giờ với một lịch khác bạn đã đồng ý, hãy liên hệ người thuê để sắp xếp lại nếu cần.';

const TABS: { key: LandlordTab; label: string }[] = [
  { key: 'pending', label: 'Chờ xử lý' },
  { key: 'accepted', label: 'Đã đồng ý' },
  { key: 'closed', label: 'Đã đóng' },
];

// Đang mở khung nhập (lý do từ chối / giờ đề xuất) ở lịch nào.
type Panel = { id: number; mode: 'decline' | 'reschedule' } | null;

export default function LandlordAppointmentsPage() {
  const [tab, setTab] = useState<LandlordTab>('pending');
  const [list, setList] = useState<LandlordAppointment[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingCount, setPendingCount] = useState(0);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);

  const reloadCount = useCallback(() => {
    fetchPendingCount()
      .then(setPendingCount)
      .catch(() => setPendingCount(0));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setList(null);
    setLoadError('');
    setPanel(null);
    api<LandlordAppointment[]>(`/api/landlord/appointments?tab=${tab}`)
      .then((items) => {
        if (!cancelled) setList(items);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(errorText(err));
          setList([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  useEffect(reloadCount, [reloadCount]);

  function selectTab(next: LandlordTab) {
    setError('');
    setNotice('');
    setTab(next);
  }

  /** Gửi một thao tác; thành công thì lịch rời khỏi tab hiện tại (đổi trạng thái), báo Header tải lại số lịch chờ. */
  async function run(a: LandlordAppointment, action: string, body: object | undefined, onDone: (res: unknown) => string) {
    if (busyId !== null) return;
    setError('');
    setNotice('');
    setBusyId(a.id);
    try {
      const res = await api<unknown>(`/api/landlord/appointments/${a.id}/${action}`, {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setNotice(onDone(res));
      setList((items) => (items ?? []).filter((x) => x.id !== a.id));
      setPanel(null);
      reloadCount();
      notifyPendingChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  }

  const accept = (a: LandlordAppointment) =>
    run(a, 'accept', undefined, (res) => ((res as AcceptAppointmentResult).overlapWarning ? OVERLAP_NOTICE : 'Đã đồng ý lịch hẹn'));

  function decline(a: LandlordAppointment, reasonRaw: string) {
    const reason = reasonRaw.trim();
    if (reason.length > REASON_MAX) return setError(`Lý do tối đa ${REASON_MAX} ký tự`);
    return run(a, 'decline', reason ? { reason } : {}, () => 'Đã từ chối lịch hẹn');
  }

  function reschedule(a: LandlordAppointment, slot: SlotValue) {
    if (!slot.date || !slot.time) return setError('Vui lòng chọn giờ đề xuất');
    return run(a, 'reschedule', { proposedAt: toVnIso(slot.date, slot.time) }, () => 'Đã gửi đề xuất giờ khác cho người thuê');
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Lịch hẹn</h1>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => selectTab(t.key)}>
            {t.key === 'pending' && pendingCount > 0 ? `${t.label} (${pendingCount})` : t.label}
          </button>
        ))}
      </div>
      {notice && (
        <p className={notice === OVERLAP_NOTICE ? 'warn-note' : 'success'} role="status">
          {notice}
        </p>
      )}
      {(error || loadError) && (
        <div className="error" role="alert">
          {error || loadError}
        </div>
      )}
      {list === null && <p>Đang tải...</p>}
      {list?.length === 0 && !loadError && (
        <div className="box">
          <p>Chưa có lịch hẹn nào</p>
        </div>
      )}
      <ul className="appt-list">
        {list?.map((a) => (
          <AppointmentItem
            key={a.id}
            a={a}
            busy={busyId === a.id}
            panel={panel?.id === a.id ? panel.mode : null}
            onOpen={(mode) => {
              setError('');
              setPanel({ id: a.id, mode });
            }}
            onClose={() => {
              setError('');
              setPanel(null);
            }}
            onAccept={() => accept(a)}
            onDecline={(reason) => decline(a, reason)}
            onReschedule={(slot) => reschedule(a, slot)}
          />
        ))}
      </ul>
    </div>
  );
}

interface ItemProps {
  a: LandlordAppointment;
  busy: boolean;
  panel: 'decline' | 'reschedule' | null;
  onOpen: (mode: 'decline' | 'reschedule') => void;
  onClose: () => void;
  onAccept: () => void;
  onDecline: (reason: string) => void;
  onReschedule: (slot: SlotValue) => void;
}

function AppointmentItem({ a, busy, panel, onOpen, onClose, onAccept, onDecline, onReschedule }: ItemProps) {
  const [reason, setReason] = useState('');
  const [slot, setSlot] = useState<SlotValue>(() => ({ date: todayVn(), time: '' }));
  // Chỉ lịch đang chờ chủ trọ mới xử lý được; lịch quá hạn chỉ còn Từ chối.
  const actionable = a.status === 'pending';

  return (
    <li className="appt">
      {a.room.coverUrl ? (
        <img className="appt-thumb" src={a.room.coverUrl} alt={`Ảnh của ${a.room.title}`} />
      ) : (
        <div className="appt-thumb empty">Chưa có ảnh</div>
      )}
      <div className="appt-info">
        <h2>
          <Link to={`/phong/${a.room.id}`}>{a.room.title}</Link>
        </h2>
        <div className="m">
          Người thuê: {a.tenant.fullName} · <span>📞 {a.tenant.phone}</span> · {formatVnDateTime(a.scheduledAt)}
        </div>
        {a.status === 'rescheduled' && a.proposedAt && (
          <div className="m">
            Bạn đề xuất: <b>{formatVnDateTime(a.proposedAt)}</b> — đang chờ người thuê trả lời
          </div>
        )}
        {a.message && <div className="m">"{a.message}"</div>}
        {a.overlapsAccepted && <div className="warnline">{OVERLAP_LINE}</div>}
        <StatusBadge status={a.status} isOverdue={a.isOverdue} />
      </div>
      {actionable && (
        <div className="acts">
          {!a.isOverdue && (
            <button type="button" className="btn sm" disabled={busy} onClick={onAccept}>
              Đồng ý
            </button>
          )}
          {!a.isOverdue && (
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onOpen('reschedule')}>
              Đề xuất giờ khác
            </button>
          )}
          <button type="button" className="btn sm danger" disabled={busy} onClick={() => onOpen('decline')}>
            Từ chối
          </button>
        </div>
      )}
      {actionable && panel === 'decline' && (
        <div className="appt-panel">
          <div className="field">
            <label htmlFor={`reason-${a.id}`}>Lý do (không bắt buộc)</label>
            <textarea id={`reason-${a.id}`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="acts">
            <button type="button" className="btn sm danger" disabled={busy} onClick={() => onDecline(reason)}>
              Xác nhận từ chối
            </button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      )}
      {actionable && !a.isOverdue && panel === 'reschedule' && (
        <div className="appt-panel">
          <SlotPicker idPrefix={`reschedule-${a.id}`} value={slot} onChange={setSlot} />
          <div className="acts">
            <button type="button" className="btn sm" disabled={busy} onClick={() => onReschedule(slot)}>
              Gửi đề xuất
            </button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
