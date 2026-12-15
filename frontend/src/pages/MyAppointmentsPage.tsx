import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { TenantAppointment } from '../api/types';
import { formatVnDateTime } from '../appointments';
import StatusBadge from '../components/StatusBadge';
import { errorText } from '../rooms';

export const CANCEL_CONFIRM = 'Huỷ lịch hẹn này?';

type TenantAction = 'cancel' | 'accept-reschedule' | 'decline-reschedule';

export default function MyAppointmentsPage() {
  const [list, setList] = useState<TenantAppointment[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<TenantAppointment[]>('/api/my/appointments')
      .then((items) => {
        if (!cancelled) setList(items);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorText(err));
          setList([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function act(a: TenantAppointment, action: TenantAction) {
    if (busyId !== null) return;
    if (action === 'cancel' && !window.confirm(CANCEL_CONFIRM)) return;
    setError('');
    setBusyId(a.id);
    try {
      const updated = await api<TenantAppointment>(`/api/appointments/${a.id}/${action}`, { method: 'POST' });
      setList((items) => (items ?? []).map((x) => (x.id === a.id ? updated : x)));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Lịch hẹn của tôi</h1>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {list === null && <p>Đang tải...</p>}
      {list?.length === 0 && !error && (
        <div className="box">
          <p>Bạn chưa có lịch hẹn nào</p>
          <Link to="/tim-phong">Tìm phòng</Link>
        </div>
      )}
      <ul className="appt-list">
        {list?.map((a) => (
          <AppointmentItem key={a.id} a={a} busy={busyId === a.id} onAct={act} />
        ))}
      </ul>
    </div>
  );
}

function AppointmentItem({ a, busy, onAct }: { a: TenantAppointment; busy: boolean; onAct: (a: TenantAppointment, action: TenantAction) => void }) {
  const reason = a.status === 'declined' ? a.declineReason : a.status === 'cancelled' ? a.cancelReason : null;
  const canCancel = a.status === 'pending' || a.status === 'accepted';
  const canAnswer = a.status === 'rescheduled';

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
        {a.status === 'rescheduled' && a.proposedAt ? (
          <div className="m">
            Chủ trọ đề xuất: <b>{formatVnDateTime(a.proposedAt)}</b> (bạn hẹn {formatVnDateTime(a.scheduledAt)})
          </div>
        ) : (
          <div className="m">{formatVnDateTime(a.scheduledAt)}</div>
        )}
        {a.status === 'accepted' && (
          <div className="m">
            Chủ trọ {a.landlord.fullName}
            {a.landlord.phone && <> · <span>📞 {a.landlord.phone}</span></>}
          </div>
        )}
        {reason && <div className="m">Lý do: {reason}</div>}
        <StatusBadge status={a.status} isOverdue={a.isOverdue} />
      </div>
      <div className="acts">
        {canCancel && (
          <button type="button" className="btn sm danger" disabled={busy} onClick={() => onAct(a, 'cancel')}>
            Huỷ lịch
          </button>
        )}
        {canAnswer && !a.isOverdue && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => onAct(a, 'accept-reschedule')}>
            Đồng ý giờ mới
          </button>
        )}
        {canAnswer && (
          <button type="button" className="btn sm danger" disabled={busy} onClick={() => onAct(a, 'decline-reschedule')}>
            Từ chối
          </button>
        )}
      </div>
    </li>
  );
}
