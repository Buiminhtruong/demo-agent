import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { RealtimeEnvelope } from '@shisetsu/shared';
import type { ReactNode } from 'react';
import {
  fakeIo,
  fakeSockets,
  lastFakeSocket,
  resetFakeSockets,
} from '../../test-utils/fake-socket';
import { login, logout } from '../api/client';
import { createMemoryStorage } from '../auth/memory-storage';
import { AuthProvider, useAuth } from '../auth/session';
import type { Session } from '../auth/storage';
import type { ConnectFn } from './client';
import { RealtimeProvider, useRealtime } from './provider';

jest.mock('../api/client', () => {
  const actual = jest.requireActual('../api/client');
  return { ...actual, login: jest.fn(), logout: jest.fn(async () => undefined) };
});
const logoutMock = logout as jest.MockedFunction<typeof logout>;
const loginMock = login as jest.MockedFunction<typeof login>;

const NOW = new Date('2026-12-21T01:00:00.000Z');
const session: Session = {
  token: 'session-token',
  expiresAt: '2026-12-22T01:00:00.000Z',
  user: { id: 'u1', employeeCode: 'T-STAFF-01', name: 'Staff', displayName: null, role: 'staff' },
  passwordChangeRequired: false,
};

const envelope = (id: number): RealtimeEnvelope => ({
  id,
  event: 'message:new',
  data: { n: id },
  at: '2026-12-21T01:00:00.000Z',
});

async function setup(stored: Session | null = session) {
  const storage = createMemoryStorage();
  if (stored) await storage.saveSession(stored);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthProvider storage={storage} now={() => NOW}>
      <RealtimeProvider connect={fakeIo as unknown as ConnectFn}>{children}</RealtimeProvider>
    </AuthProvider>
  );
  const hook = await renderHook(() => ({ auth: useAuth(), realtime: useRealtime() }), { wrapper });
  await waitFor(() => expect(hook.result.current.auth.ready).toBe(true));
  return { storage, ...hook };
}

describe('RealtimeProvider', () => {
  beforeEach(() => {
    resetFakeSockets();
    logoutMock.mockClear();
  });

  it('signed in → connects with the session token to the API URL', async () => {
    await setup();
    expect(fakeSockets).toHaveLength(1);
    expect(lastFakeSocket().url).toBe('http://localhost:3000');
    expect(lastFakeSocket().lastHandshake).toEqual({ token: 'session-token' });
  });

  it('not signed in → no connection', async () => {
    const t = await setup(null);
    expect(fakeSockets).toHaveLength(0);
    expect(t.result.current.realtime.status).toBe('off');
  });

  it('temporary password not changed yet → no connection until it is changed', async () => {
    await setup({ ...session, passwordChangeRequired: true });
    expect(fakeSockets).toHaveLength(0);
  });

  it('status follows the connection', async () => {
    const t = await setup();
    expect(t.result.current.realtime.status).toBe('connecting');
    await act(async () => lastFakeSocket().accept());
    expect(t.result.current.realtime.status).toBe('connected');
    await act(async () => lastFakeSocket().drop());
    expect(t.result.current.realtime.status).toBe('reconnecting');
  });

  it('subscribe(event) gets each new event once; unsubscribe stops it', async () => {
    const t = await setup();
    const got: number[] = [];
    const off = t.result.current.realtime.subscribe('message:new', (e) => got.push(e.id));
    const socket = lastFakeSocket();
    await act(async () => {
      socket.accept();
      socket.serverEmit('sync:ready', { latestEventId: 0 });
      socket.serverEmit('message:new', envelope(1));
      socket.serverEmit('message:new', envelope(1));
      socket.serverEmit('post:new', { ...envelope(2), event: 'post:new' });
    });
    off();
    await act(async () => socket.serverEmit('message:new', envelope(3)));
    expect(got).toEqual([1]);
  });

  it('subscribers of sync:reset are told to reload', async () => {
    const t = await setup();
    const resets: unknown[] = [];
    t.result.current.realtime.subscribe('sync:reset', (p) => resets.push(p));
    await act(async () => lastFakeSocket().serverEmit('sync:reset', { latestEventId: 9 }));
    expect(resets).toEqual([{ latestEventId: 9 }]);
  });

  it('a handler that throws does not stop the others', async () => {
    const t = await setup();
    const got: number[] = [];
    t.result.current.realtime.subscribe('message:new', () => {
      throw new Error('bad screen');
    });
    t.result.current.realtime.subscribe('message:new', (e) => got.push(e.id));
    await act(async () => lastFakeSocket().serverEmit('message:new', envelope(1)));
    expect(got).toEqual([1]);
  });

  it.each([
    ['force_logout', 'auth.login.sessionEnded'],
    ['password_changed', 'auth.login.sessionEnded'],
    ['session_invalid', 'auth.login.sessionEnded'],
    ['locked', 'errors.ACCOUNT_LOCKED'],
  ])('session:revoked (%s) → signed out on this device only, notice %s', async (reason, notice) => {
    const t = await setup();
    await act(async () => lastFakeSocket().serverEmit('session:revoked', { reason }));
    await waitFor(() => expect(t.result.current.auth.session).toBeNull());
    expect(t.result.current.auth.notice).toBe(notice);
    await expect(t.storage.loadSession()).resolves.toBeNull();
    expect(logoutMock).not.toHaveBeenCalled();
    expect(lastFakeSocket().active).toBe(false);
  });

  it('session:revoked (logout, e.g. from another tab) → signed out without a notice', async () => {
    const t = await setup();
    await act(async () => lastFakeSocket().serverEmit('session:revoked', { reason: 'logout' }));
    await waitFor(() => expect(t.result.current.auth.session).toBeNull());
    expect(t.result.current.auth.notice).toBeNull();
  });

  it('handshake refused as UNAUTHORIZED → signed out with the notice', async () => {
    const t = await setup();
    await act(async () => lastFakeSocket().connectError('UNAUTHORIZED'));
    await waitFor(() => expect(t.result.current.auth.session).toBeNull());
    expect(t.result.current.auth.notice).toBe('auth.login.sessionEnded');
  });

  it('sign-out closes the connection', async () => {
    const t = await setup();
    const socket = lastFakeSocket();
    await act(async () => socket.accept());
    await act(async () => t.result.current.auth.signOut());
    expect(socket.active).toBe(false);
    expect(socket.connected).toBe(false);
    expect(t.result.current.realtime.status).toBe('off');
  });

  it('a revoke arriving after the user signed out does not overwrite the sign-out', async () => {
    const t = await setup();
    const socket = lastFakeSocket();
    await act(async () => t.result.current.auth.signOut({ notice: 'auth.changePassword.success' }));
    await act(async () => socket.serverEmit('session:revoked', { reason: 'logout' }));
    expect(t.result.current.auth.notice).toBe('auth.changePassword.success');
  });

  it('subscriptions survive a new session (sign out, then sign in again)', async () => {
    const t = await setup();
    const got: number[] = [];
    t.result.current.realtime.subscribe('message:new', (e) => got.push(e.id));
    await act(async () => t.result.current.auth.signOut());
    loginMock.mockResolvedValueOnce({ ...session, token: 'second-token' });
    await act(async () => {
      await t.result.current.auth.signIn('T-STAFF-01', 'pw');
    });
    expect(fakeSockets).toHaveLength(2);
    const second = lastFakeSocket();
    expect(second.lastHandshake).toEqual({ token: 'second-token' });
    await act(async () => second.serverEmit('message:new', envelope(1)));
    expect(got).toEqual([1]);
  });
});
