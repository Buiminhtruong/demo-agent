import type { Server } from 'socket.io';
import type { RealtimeEventLog } from './event-log';
import { RealtimeService } from './realtime.service';

function setup(append: () => Promise<unknown>) {
  const log = { append: jest.fn(append) };
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  const service = new RealtimeService(log as unknown as RealtimeEventLog);
  service.attach({ to } as unknown as Server);
  return { service, log, to, emit };
}

describe('RealtimeService.emitToUser', () => {
  const envelope = { id: 4, event: 'message:new', data: { x: 1 }, at: '2026-12-18T00:00:00.000Z' };

  it('logs the event, then emits the envelope to the user room only', async () => {
    const t = setup(async () => envelope);
    await expect(t.service.emitToUser('u1', 'message:new', { x: 1 })).resolves.toEqual(envelope);
    expect(t.log.append).toHaveBeenCalledWith('u1', 'message:new', { x: 1 });
    expect(t.to).toHaveBeenCalledWith('user:u1');
    expect(t.emit).toHaveBeenCalledWith('message:new', envelope);
  });

  it('Redis failure → null, nothing emitted, no exception for the caller', async () => {
    const t = setup(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(t.service.emitToUser('u1', 'message:new', {})).resolves.toBeNull();
    expect(t.emit).not.toHaveBeenCalled();
  });
});
