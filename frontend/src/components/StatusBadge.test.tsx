import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import StatusBadge from './StatusBadge';

describe('StatusBadge', () => {
  it.each([
    ['pending', 'Chờ chủ trọ', 'wait'],
    ['accepted', 'Đã đồng ý', 'ok'],
    ['declined', 'Đã từ chối', 'no'],
    ['rescheduled', 'Chủ trọ đề xuất giờ khác', 're'],
    ['cancelled', 'Đã huỷ', 'late'],
  ] as const)('%s hiện "%s"', (status, label, cls) => {
    render(<StatusBadge status={status} isOverdue={false} />);
    const el = screen.getByText(label);
    expect(el).toHaveClass('st', cls);
  });

  it.each(['pending', 'rescheduled'] as const)('%s quá hạn: hiện "Quá hạn" màu xám, không hiện nhãn gốc', (status) => {
    render(<StatusBadge status={status} isOverdue />);
    expect(screen.getByText('Quá hạn')).toHaveClass('st', 'late');
    expect(screen.queryByText('Chờ chủ trọ')).not.toBeInTheDocument();
    expect(screen.queryByText('Chủ trọ đề xuất giờ khác')).not.toBeInTheDocument();
  });
});
