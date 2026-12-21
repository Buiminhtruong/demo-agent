import { act, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { getHealth, logout } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { appRoutes, staffSession } from '../test-utils/auth-app';
import { fakeSockets, lastFakeSocket, resetFakeSockets } from '../test-utils/fake-socket';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return { ...actual, getHealth: jest.fn(), logout: jest.fn() };
});

jest.mock('../src/auth/storage', () => {
  const actual = jest.requireActual('../src/auth/storage');
  const { createMemoryStorage } = jest.requireActual('../src/auth/memory-storage');
  return { ...actual, authStorage: createMemoryStorage() };
});

// The first router render of a file compiles many modules: slow on a busy machine.
jest.setTimeout(30_000);

const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const logoutMock = logout as jest.MockedFunction<typeof logout>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

async function openSignedIn() {
  await storage.saveSession(staffSession);
  await renderRouter(appRoutes, { initialUrl: '/' });
  expect(await screen.findByText('施設トーク')).toBeTruthy();
}

describe('realtime connection of the signed-in app', () => {
  beforeEach(() => {
    for (const m of [getHealthMock, logoutMock]) m.mockReset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
    logoutMock.mockResolvedValue(undefined);
    storage.reset();
    resetFakeSockets();
  });

  it('signed in → the app opens a realtime connection with its session token', async () => {
    await openSignedIn();
    await waitFor(() => expect(fakeSockets).toHaveLength(1));
    expect(lastFakeSocket().lastHandshake).toEqual({ token: 'session-token' });
  });

  it('forced logout (session:revoked) → login screen with the message, session forgotten', async () => {
    await openSignedIn();
    await waitFor(() => expect(fakeSockets).toHaveLength(1));

    await act(async () =>
      lastFakeSocket().serverEmit('session:revoked', { reason: 'force_logout' }),
    );

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(
      await screen.findByText('ログイン状態が終了しました。もう一度ログインしてください。'),
    ).toBeTruthy();
    await expect(storage.loadSession()).resolves.toBeNull();
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('account locked (session:revoked locked) → login screen says the account is locked', async () => {
    await openSignedIn();
    await waitFor(() => expect(fakeSockets).toHaveLength(1));

    await act(async () => lastFakeSocket().serverEmit('session:revoked', { reason: 'locked' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(
      await screen.findByText('このアカウントはロックされています。管理者にお問い合わせください。'),
    ).toBeTruthy();
  });

  it('not signed in → no realtime connection', async () => {
    await renderRouter(appRoutes, { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(fakeSockets).toHaveLength(0);
  });
});
