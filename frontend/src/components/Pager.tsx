interface Props {
  page: number;
  total: number;
  pageSize: number;
  onChange(page: number): void;
}

export default function Pager({ page, total, pageSize, onChange }: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Phân trang">
      <button type="button" className="btn ghost sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Trước
      </button>
      <span>
        Trang {page}/{pages}
      </span>
      <button type="button" className="btn ghost sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Sau
      </button>
    </nav>
  );
}
