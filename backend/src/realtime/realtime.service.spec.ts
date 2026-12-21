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

describe('RealtimeService.revokeSessions', () => {
  function revokeSetup(opts: { attached?: boolean; failing?: boolean } = {}) {
    const calls: string[] = [];
    const server = {
      to: jest.fn((rooms: string[]) => ({
        emit: jest.fn((event: string, payload: unknown) => {
          if (opts.failing) throw new Error('adapter down');
          calls.push(`emit ${rooms.join(',')} ${event} ${JSON.stringify(payload)}`);
        }),
      })),
      in: jest.fn((rooms: string[]) => ({
        disconnectSockets: jest.fn((close: boolean) =>
          calls.push(`disconnect ${rooms.join(',')} ${close}`),
        ),
      })),
      local: {
        in: jest.fn((rooms: string[]) => ({
          disconnectSockets: jest.fn((close: boolean) =>
            calls.push(`local disconnect ${rooms.join(',')} ${close}`),
          ),
        })),
      },
    };
    const service = new RealtimeService({} as RealtimeEventLog);
    if (opts.attached !== false) service.attach(server as unknown as Server);
    return { service, server, calls };
  }

  it('tells the session rooms session:revoked, then closes their connections here and elsewhere', () => {
    const t = revokeSetup();
    t.service.revokeSessions(['s1', 's2'], 'force_logout');
    // The local close does not depend on Redis (the adapter only publishes the remote one).
    expect(t.calls).toEqual([
      'emit session:s1,session:s2 session:revoked {"reason":"force_logout"}',
      'local disconnect session:s1,session:s2 true',
      'disconnect session:s1,session:s2 true',
    ]);
  });

  it('no session ids → nothing sent', () => {
    const t = revokeSetup();
    t.service.revokeSessions([], 'locked');
    expect(t.server.to).not.toHaveBeenCalled();
    expect(t.server.in).not.toHaveBeenCalled();
  });

  it('before the gateway started → no-op', () => {
    expect(() =>
      revokeSetup({ attached: false }).service.revokeSessions(['s1'], 'logout'),
    ).not.toThrow();
  });

  it('adapter failure never reaches the caller (the revoke is already committed)', () => {
    const t = revokeSetup({ failing: true });
    expect(() => t.service.revokeSessions(['s1'], 'logout')).not.toThrow();
  });
});
