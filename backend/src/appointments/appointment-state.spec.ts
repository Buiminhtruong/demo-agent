import { ConflictException } from '@nestjs/common';
import {
  Action,
  Actor,
  APPOINTMENT_STATUSES,
  AppointmentStatus,
  isOverdue,
  transition,
} from './appointment-state';

describe('transition', () => {
  const valid: [AppointmentStatus, Action, Actor, AppointmentStatus][] = [
    ['pending', 'accept', 'landlord', 'accepted'],
    ['pending', 'decline', 'landlord', 'declined'],
    ['pending', 'reschedule', 'landlord', 'rescheduled'],
    ['rescheduled', 'acceptReschedule', 'tenant', 'accepted'],
    ['rescheduled', 'declineReschedule', 'tenant', 'cancelled'],
    ['pending', 'cancel', 'tenant', 'cancelled'],
    ['rescheduled', 'cancel', 'tenant', 'cancelled'],
    ['accepted', 'cancel', 'tenant', 'cancelled'],
    ['pending', 'cancel', 'system', 'cancelled'],
    ['rescheduled', 'cancel', 'system', 'cancelled'],
    ['accepted', 'cancel', 'system', 'cancelled'],
  ];

  it.each(valid)('%s --%s (%s)--> %s', (from, action, actor, to) => {
    expect(transition({ status: from }, action, actor)).toBe(to);
  });

  // Mọi tổ hợp còn lại đều bị cấm.
  const actions: Action[] = [
    'accept',
    'decline',
    'reschedule',
    'acceptReschedule',
    'declineReschedule',
    'cancel',
  ];
  const actors: Actor[] = ['tenant', 'landlord', 'system'];
  const invalid: [AppointmentStatus, Action, Actor][] = [];
  for (const status of APPOINTMENT_STATUSES) {
    for (const action of actions) {
      for (const actor of actors) {
        const ok = valid.some(
          ([f, a, r]) => f === status && a === action && r === actor,
        );
        if (!ok) invalid.push([status, action, actor]);
      }
    }
  }

  it('có đúng 11 bước hợp lệ, còn lại đều cấm', () => {
    expect(invalid).toHaveLength(5 * 6 * 3 - 11);
  });

  it.each(invalid)('%s --%s (%s)--> ném ConflictException', (from, action, actor) => {
    expect(() => transition({ status: from }, action, actor)).toThrow(
      ConflictException,
    );
  });

  it('ví dụ cấm cụ thể: accepted → decline, cancelled → cancel, chủ trọ không huỷ thay người thuê', () => {
    expect(() => transition({ status: 'accepted' }, 'decline', 'landlord')).toThrow(
      ConflictException,
    );
    expect(() => transition({ status: 'cancelled' }, 'cancel', 'tenant')).toThrow(
      ConflictException,
    );
    expect(() => transition({ status: 'pending' }, 'cancel', 'landlord')).toThrow(
      ConflictException,
    );
    expect(() => transition({ status: 'pending' }, 'accept', 'tenant')).toThrow(
      ConflictException,
    );
  });
});

describe('isOverdue', () => {
  const now = new Date('2026-11-22T03:00:00Z');
  const past = new Date('2026-11-22T02:30:00Z');
  const future = new Date('2026-11-22T03:30:00Z');

  it('pending: quá hạn khi giờ hẹn đã qua (giờ hẹn < bây giờ)', () => {
    expect(isOverdue({ status: 'pending', scheduledAt: past, proposedAt: null }, now)).toBe(true);
    expect(
      isOverdue({ status: 'pending', scheduledAt: new Date(now.getTime() - 1), proposedAt: null }, now),
    ).toBe(true);
    expect(isOverdue({ status: 'pending', scheduledAt: future, proposedAt: null }, now)).toBe(false);
  });

  it('biên: giờ hẹn đúng bằng bây giờ → CHƯA quá hạn (pending và rescheduled)', () => {
    expect(isOverdue({ status: 'pending', scheduledAt: now, proposedAt: null }, now)).toBe(false);
    expect(isOverdue({ status: 'rescheduled', scheduledAt: past, proposedAt: now }, now)).toBe(false);
  });

  it('rescheduled: tính theo giờ chủ trọ đề xuất', () => {
    expect(
      isOverdue({ status: 'rescheduled', scheduledAt: future, proposedAt: past }, now),
    ).toBe(true);
    expect(
      isOverdue({ status: 'rescheduled', scheduledAt: past, proposedAt: future }, now),
    ).toBe(false);
  });

  it.each(['accepted', 'declined', 'cancelled'] as AppointmentStatus[])(
    '%s: không bao giờ quá hạn',
    (status) => {
      expect(isOverdue({ status, scheduledAt: past, proposedAt: past }, now)).toBe(false);
    },
  );
});
