import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, getHealth, logout } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { appRoutes, staffSession } from '../test-utils/auth-app';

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

async function openHome() {
  await renderRouter(appRoutes, { initialUrl: '/' });
}

describe('entry route "/"', () => {
  beforeEach(() => {
    // mockReset (not clear) also drops queued mockResolvedValueOnce values of a failed test.
    for (const m of [getHealthMock, logoutMock]) m.mockReset();
    storage.reset();
    logoutMock.mockResolvedValue(undefined);
  });

  it('not signed in → login screen', async () => {
    await openHome();

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(getHealthMock).not.toHaveBeenCalled();
  });

  it('signed in → placeholder home: app name, connecting state, logout', async () => {
    await storage.saveSession(staffSession);
    getHealthMock.mockReturnValue(new Promise(() => {}));

    await openHome();

    expect(await screen.findByText('施設トーク')).toBeTruthy();
    expect(screen.getByText('サーバーに接続中…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ログアウト' })).toBeTruthy();
    expect(screen).toHavePathname('/');
  });

  it('signed in, server up → connected message', async () => {
    await storage.saveSession(staffSession);
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });

    await openHome();

    expect(await screen.findByText('サーバーに接続しました')).toBeTruthy();
    expect(screen.queryByText('サーバーに接続中…')).toBeNull();
  });

  it('signed in, server down → error message in Japanese', async () => {
    await storage.saveSession(staffSession);
    getHealthMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'down', 503));

    await openHome();

    expect(
      await screen.findByText('サーバーに接続できません。しばらくしてから再度お試しください。'),
    ).toBeTruthy();
  });

  it('logout → server logout with the token, session forgotten, login screen', async () => {
    await storage.saveSession(staffSession);
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
    await openHome();

    await fireEvent.press(await screen.findByRole('button', { name: 'ログアウト' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(logoutMock).toHaveBeenCalledWith('session-token');
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('logout while offline still signs out locally', async () => {
    await storage.saveSession(staffSession);
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
    logoutMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'));
    await openHome();

    await fireEvent.press(await screen.findByRole('button', { name: 'ログアウト' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('stored session of a temporary password → change-password screen', async () => {
    await storage.saveSession({ ...staffSession, passwordChangeRequired: true });

    await openHome();

    await waitFor(() => expect(screen).toHavePathname('/change-password'));
  });

  it('password change required: logout on the change screen signs out', async () => {
    await storage.saveSession({ ...staffSession, passwordChangeRequired: true });
    await openHome();
    await waitFor(() => expect(screen).toHavePathname('/change-password'));

    await fireEvent.press(await screen.findByRole('button', { name: 'ログアウト' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(logoutMock).toHaveBeenCalledWith('session-token');
  });

  it('forgot-password screen: back to login', async () => {
    await renderRouter(appRoutes, { initialUrl: '/forgot-password' });
    expect(await screen.findByText('パスワード再設定')).toBeTruthy();

    await fireEvent.press(screen.getByRole('link', { name: 'ログイン画面に戻る' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
  });
});
