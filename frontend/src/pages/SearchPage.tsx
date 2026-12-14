import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { District, Province, RoomSearchResult } from '../api/types';
import Pager from '../components/Pager';
import RoomCard from '../components/RoomCard';
import { errorText } from '../rooms';

interface Range {
  key: string;
  label: string;
  min?: number;
  max?: number;
}

// Khoảng liền nhau, bao gồm cả hai đầu (backend so sánh >= và <=).
const PRICE_RANGES: Range[] = [
  { key: 'lt2', label: 'Dưới 2 triệu', max: 1_999_999 },
  { key: '2-4', label: '2–4 triệu', min: 2_000_000, max: 4_000_000 },
  { key: '4-6', label: '4–6 triệu', min: 4_000_001, max: 6_000_000 },
  { key: 'gt6', label: 'Trên 6 triệu', min: 6_000_001 },
];

const AREA_RANGES: Range[] = [
  { key: 'lt15', label: 'Dưới 15 m²', max: 14 },
  { key: '15-30', label: '15–30 m²', min: 15, max: 30 },
  { key: '30-50', label: '30–50 m²', min: 31, max: 50 },
  { key: 'gt50', label: 'Trên 50 m²', min: 51 },
];

const SORTS = [
  { key: 'newest', label: 'Mới nhất' },
  { key: 'price_asc', label: 'Giá tăng dần' },
  { key: 'price_desc', label: 'Giá giảm dần' },
];

function findRange(list: Range[], key: string | null): Range | undefined {
  return list.find((r) => r.key === key);
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();

  // Đọc bộ lọc từ URL; giá trị lạ bị bỏ qua.
  const province = params.get('tinh') ?? '';
  const district = province ? (params.get('quan') ?? '') : '';
  const price = findRange(PRICE_RANGES, params.get('gia'));
  const area = findRange(AREA_RANGES, params.get('dt'));
  const q = (params.get('q') ?? '').trim();
  const sort = SORTS.some((s) => s.key === params.get('sort')) ? (params.get('sort') as string) : 'newest';
  // Máy chủ nhận tối đa 9 chữ số; số trang lạ hoặc quá lớn coi như trang 1.
  const pageRaw = params.get('page') ?? '';
  const page = /^\d{1,9}$/.test(pageRaw) && Number(pageRaw) > 1 ? Number(pageRaw) : 1;

  const apiQuery = useMemo(() => {
    const p = new URLSearchParams();
    if (province) p.set('provinceCode', province);
    if (district) p.set('districtCode', district);
    if (price?.min !== undefined) p.set('priceMin', String(price.min));
    if (price?.max !== undefined) p.set('priceMax', String(price.max));
    if (area?.min !== undefined) p.set('areaMin', String(area.min));
    if (area?.max !== undefined) p.set('areaMax', String(area.max));
    if (q) p.set('q', q);
    if (sort !== 'newest') p.set('sort', sort);
    if (page > 1) p.set('page', String(page));
    return p.toString();
  }, [province, district, price, area, q, sort, page]);

  const [keyword, setKeyword] = useState(q);
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [result, setResult] = useState<RoomSearchResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  // Từ khoá trên URL đổi (vd bấm Back) thì ô nhập theo.
  useEffect(() => setKeyword(q), [q]);

  useEffect(() => {
    let cancelled = false;
    api<Province[]>('/api/locations/provinces')
      .then((list) => !cancelled && setProvinces(list))
      .catch(() => {
        /* không nạp được danh sách tỉnh: bộ lọc tỉnh trống, tìm kiếm vẫn dùng được */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!province) {
      setDistricts([]);
      return;
    }
    let cancelled = false;
    api<District[]>(`/api/locations/provinces/${province}/districts`)
      .then((list) => !cancelled && setDistricts(list))
      .catch(() => !cancelled && setDistricts([]));
    return () => {
      cancelled = true;
    };
  }, [province]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api<RoomSearchResult>(`/api/rooms${apiQuery ? `?${apiQuery}` : ''}`)
      .then((r) => {
        if (cancelled) return;
        setResult(r);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setResult(null);
        setError(errorText(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiQuery]);

  /** Đổi bộ lọc: ghi lên URL; giá trị rỗng thì bỏ khỏi URL; về trang 1 trừ khi đang đổi trang. */
  function update(patch: Record<string, string>) {
    const next = new URLSearchParams(params);
    if (!('page' in patch)) next.delete('page');
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    update({ q: keyword.trim() });
  }

  return (
    <div className="wrap search-page">
      <h1>Tìm phòng</h1>
      <form className="form box search-filters" onSubmit={onSubmit}>
        <div className="field search-q">
          <label htmlFor="sp-q">Từ khoá</label>
          <div className="search-q-row">
            <input id="sp-q" maxLength={100} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Vd: gác lửng, gần trường" />
            <button className="btn" type="submit">
              Tìm
            </button>
          </div>
        </div>
        <div className="filter-grid">
          <div className="field">
            <label htmlFor="sp-province">Tỉnh/Thành phố</label>
            <select id="sp-province" value={province} onChange={(e) => update({ tinh: e.target.value, quan: '' })}>
              <option value="">Tất cả</option>
              {provinces.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sp-district">Quận/Huyện</label>
            <select id="sp-district" value={district} disabled={!province} onChange={(e) => update({ quan: e.target.value })}>
              <option value="">Tất cả</option>
              {districts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sp-price">Giá</label>
            <select id="sp-price" value={price?.key ?? ''} onChange={(e) => update({ gia: e.target.value })}>
              <option value="">Tất cả</option>
              {PRICE_RANGES.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sp-area">Diện tích</label>
            <select id="sp-area" value={area?.key ?? ''} onChange={(e) => update({ dt: e.target.value })}>
              <option value="">Tất cả</option>
              {AREA_RANGES.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sp-sort">Sắp xếp</label>
            <select id="sp-sort" value={sort} onChange={(e) => update({ sort: e.target.value === 'newest' ? '' : e.target.value })}>
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </form>

      {loading && <p>Đang tải...</p>}
      {!loading && error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!loading && !error && result && result.items.length === 0 && result.total === 0 && <p className="empty-note">Chưa có phòng phù hợp</p>}
      {!loading && !error && result && result.items.length === 0 && result.total > 0 && (
        <p className="empty-note">
          Trang này không còn phòng nào.{' '}
          <button type="button" className="btn ghost sm" onClick={() => update({ page: '' })}>
            Về trang 1
          </button>
        </p>
      )}
      {!loading && !error && result && result.items.length > 0 && (
        <>
          <p className="note">{result.total} phòng</p>
          <ul className="search-grid">
            {result.items.map((r) => (
              <RoomCard key={r.id} room={r} />
            ))}
          </ul>
          <Pager page={page} total={result.total} pageSize={result.pageSize} onChange={(p) => update({ page: p > 1 ? String(p) : '' })} />
        </>
      )}
    </div>
  );
}
