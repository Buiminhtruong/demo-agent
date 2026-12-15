import { startTransition, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { PENDING_CHANGED, fetchPendingCount } from '../pendingCount';

export default function Header() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const isLandlord = user?.role === 'landlord';

  // Số lịch hẹn đang chờ của chủ trọ: tải khi đăng nhập, khi đổi trang, và khi trang Lịch hẹn báo có thay đổi.
  useEffect(() => {
    if (!isLandlord) {
      setPending(0);
      return;
    }
    let cancelled = false;
    const load = () =>
      fetchPendingCount()
        .then((n) => {
          if (!cancelled) setPending(n);
        })
        .catch(() => {
          if (!cancelled) setPending(0);
        });
    load();
    window.addEventListener(PENDING_CHANGED, load);
    return () => {
      cancelled = true;
      window.removeEventListener(PENDING_CHANGED, load);
    };
  }, [isLandlord, pathname]);

  function onLogout() {
    setOpen(false);
    // Router đổi trang trong startTransition (v7_startTransition); nếu logout() chạy ngoài
    // transition thì lần render user=null (ưu tiên cao) đến trước, RequireRole của trang đang
    // mở kịp chuyển sang /dang-nhap?next=... Gộp cả hai vào cùng transition để render một lần
    // với trang "/" và user=null.
    startTransition(() => {
      navigate('/');
      logout();
    });
  }

  return (
    <header className="site-header">
      <Link className="logo" to="/">
        🏠 ThuêPhòng
      </Link>
      <nav>
        <Link to="/khach-san">Khách sạn</Link>
        {!user && (
          <>
            <Link to="/tim-phong">Tìm phòng</Link>
            <Link to="/dang-nhap">Đăng nhập</Link>
            <Link className="btn sm" to="/dang-ky">
              Đăng ký
            </Link>
          </>
        )}
        {user?.role === 'tenant' && (
          <>
            <Link to="/tim-phong">Tìm phòng</Link>
            <Link to="/lich-hen">Lịch hẹn của tôi</Link>
          </>
        )}
        {user?.role === 'landlord' && (
          <>
            <Link to="/chu-tro/phong">Phòng của tôi</Link>
            <Link to="/chu-tro/lich-hen">
              Lịch hẹn
              {pending > 0 && (
                <span className="count-badge" aria-label={`${pending} lịch hẹn đang chờ`}>
                  {pending}
                </span>
              )}
            </Link>
          </>
        )}
        {user?.role === 'admin' && (
          <>
            <Link to="/admin/phong">Quản lý tin</Link>
            <Link to="/admin/tai-khoan">Quản lý tài khoản</Link>
          </>
        )}
        {user && (
          <div className="user-menu">
            <button type="button" className="btn ghost sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <span>{user.fullName}</span> ▾
            </button>
            {open && (
              <div className="menu">
                <Link to="/doi-mat-khau" onClick={() => setOpen(false)}>
                  Đổi mật khẩu
                </Link>
                <button type="button" onClick={onLogout}>
                  Đăng xuất
                </button>
              </div>
            )}
          </div>
        )}
      </nav>
    </header>
  );
}
