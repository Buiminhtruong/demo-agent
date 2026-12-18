import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, changePassword, getHealth, login, logout } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { appRoutes, staffSession } from '../test-utils/auth-app';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    getHealth: jest.fn(),
    login: jest.fn(),
    logout: jest.fn(),
    changePassword: jest.fn(),
  };
});

jest.mock('../src/auth/storage', () => {
  const actual = jest.requireActual('../src/auth/storage');
  const { createMemoryStorage } = jest.requireActual('../src/auth/memory-storage');
  return { ...actual, authStorage: createMemoryStorage() };
});

// The first router render of a file compiles many modules: slow on a busy machine.
jest.setTimeout(30_000);

const loginMock = login as jest.MockedFunction<typeof login>;
const logoutMock = logout as jest.MockedFunction<typeof logout>;
const changeMock = changePassword as jest.MockedFunction<typeof changePassword>;
const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

const T = {
  title: 'パスワード変更',
  requiredNotice: '仮パスワードでログインしました。続けるには新しいパスワードを設定してください。',
  current: '現在のパスワード',
  newPassword: '新しいパスワード',
  confirmPassword: '新しいパスワード（確認）',
  submit: '変更する',
  logout: 'ログアウト',
  policyHint: '8文字以上で、英小文字・英大文字・数字・記号のうち3種類以上を含めてください。',
  mismatch: '新しいパスワードが一致しません。',
  tooWeak:
    'このパスワードは使用できません。8文字以上で、英小文字・英大文字・数字・記号のうち3種類以上を含めてください。過去に使ったパスワードや推測されやすいパスワードも使用できません。',
  same: '新しいパスワードが現在のパスワードと同じです。別のパスワードを入力してください。',
  currentInvalid: '現在のパスワードが正しくありません。',
  success: 'パスワードを変更しました。',
  tempExpired:
    '仮パスワードの有効期限が切れています。施設長に仮パスワードの再発行を依頼してください。',
  locked:
    'ログインの失敗が続いたため、アカウントがロックされました。施設長にお問い合わせください。',
  unauthorized: 'ログインが必要です。再度ログインしてください。',
  network: '通信エラーが発生しました。ネットワーク接続をご確認ください。',
};

const TEMP = 'Temp#1234ab';
const GOOD = 'NewPass#2026';
const requiredSession = { ...staffSession, passwordChangeRequired: true };

async function loginWith(password: string) {
  await fireEvent.changeText(await screen.findByLabelText('職員番号'), 'T-STAFF-01');
  await fireEvent.changeText(screen.getByLabelText('パスワード'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'ログイン' }));
}

/** Logs in with a temporary password and lands on the forced change screen. */
async function openForcedChange() {
  loginMock.mockResolvedValueOnce(requiredSession);
  await renderRouter(appRoutes, { initialUrl: '/login' });
  await loginWith(TEMP);
  await waitFor(() => expect(screen).toHavePathname('/change-password'));
  await screen.findByLabelText(T.current);
}

async function fill(current: string, newPassword: string, confirm: string) {
  await fireEvent.changeText(screen.getByLabelText(T.current), current);
  await fireEvent.changeText(screen.getByLabelText(T.newPassword), newPassword);
  await fireEvent.changeText(screen.getByLabelText(T.confirmPassword), confirm);
  await fireEvent.press(screen.getByRole('button', { name: T.submit }));
}

describe('forced password change screen', () => {
  beforeEach(() => {
    for (const m of [loginMock, logoutMock, changeMock, getHealthMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
    logoutMock.mockResolvedValue(undefined);
  });

  it('login with a temporary password → title, required notice, 3 hidden fields, hint, button, logout', async () => {
    await openForcedChange();

    expect(screen.getByRole('header', { name: T.title })).toBeTruthy();
    expect(screen.getByText(T.requiredNotice)).toBeTruthy();
    for (const label of [T.current, T.newPassword, T.confirmPassword]) {
      expect(screen.getByLabelText(label).props.secureTextEntry).toBe(true);
    }
    expect(screen.getByText(T.policyHint)).toBeTruthy();
    expect(screen.getByRole('button', { name: T.submit })).toBeTruthy();
    expect(screen.getByRole('button', { name: T.logout })).toBeTruthy();
  });

  it('the home screen cannot be opened before the change', async () => {
    await openForcedChange();

    await act(() => router.push('/'));

    await waitFor(() => expect(screen).toHavePathname('/change-password'));
    expect(getHealthMock).not.toHaveBeenCalled();
  });

  it('right passwords → session no longer requires a change, home with the success message', async () => {
    changeMock.mockResolvedValue(undefined);
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(changeMock).toHaveBeenCalledWith('session-token', {
      currentPassword: TEMP,
      newPassword: GOOD,
      device: expect.any(String),
    });
    expect(await screen.findByText(T.success)).toBeTruthy();
    await expect(storage.loadSession()).resolves.toEqual(staffSession);
  });

  it('after the change, logout and login again → straight to home', async () => {
    changeMock.mockResolvedValue(undefined);
    await openForcedChange();
    await fill(TEMP, GOOD, GOOD);
    await waitFor(() => expect(screen).toHavePathname('/'));

    await fireEvent.press(await screen.findByRole('button', { name: T.logout }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
    loginMock.mockResolvedValueOnce(staffSession);
    await loginWith(GOOD);

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(screen.queryByText(T.requiredNotice)).toBeNull();
    // The success message was shown once only.
    expect(screen.queryByText(T.success)).toBeNull();
  });

  it('wrong current password → error under it, that field cleared, stays on the screen', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('CURRENT_PASSWORD_INVALID', 'x', 400));
    await openForcedChange();

    await fill('wrong-temp', GOOD, GOOD);

    expect(await screen.findByText(T.currentInvalid)).toBeTruthy();
    expect(screen.getByLabelText(T.current).props.value).toBe('');
    expect(screen.getByLabelText(T.newPassword).props.value).toBe(GOOD);
    expect(screen).toHavePathname('/change-password');
    await expect(storage.loadSession()).resolves.toEqual(requiredSession);
  });

  it('new password same as the current one → error, no API call', async () => {
    await openForcedChange();

    await fill(GOOD, GOOD, GOOD);

    expect(screen.getByText(T.same)).toBeTruthy();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('empty fields → required errors, no API call', async () => {
    await openForcedChange();

    await fireEvent.press(screen.getByRole('button', { name: T.submit }));

    expect(screen.getByText('現在のパスワードを入力してください')).toBeTruthy();
    expect(screen.getByText('新しいパスワードを入力してください')).toBeTruthy();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('new fields differ → mismatch, no API call', async () => {
    await openForcedChange();

    await fill(TEMP, GOOD, `${GOOD}x`);

    expect(screen.getByText(T.mismatch)).toBeTruthy();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('weak new password → too-weak message, no API call', async () => {
    await openForcedChange();

    await fill(TEMP, 'Pass#12', 'Pass#12');

    expect(screen.getByText(T.tooWeak)).toBeTruthy();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('a pasted 129-character new password is not cut: too-weak message, no API call', async () => {
    await openForcedChange();
    const long = `Aa1#${'x'.repeat(125)}`;

    await fill(TEMP, long, long);

    expect(screen.getByLabelText(T.newPassword).props.value).toBe(long);
    expect(screen.getByLabelText(T.newPassword).props.maxLength).toBeUndefined();
    expect(screen.getByLabelText(T.confirmPassword).props.maxLength).toBeUndefined();
    expect(screen.getByText(T.tooWeak)).toBeTruthy();
    expect(changeMock).not.toHaveBeenCalled();
  });

  it('PASSWORD_TOO_WEAK from the server → too-weak message, stays', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('PASSWORD_TOO_WEAK', 'x', 400));
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);

    expect(await screen.findByText(T.tooWeak)).toBeTruthy();
    expect(screen).toHavePathname('/change-password');
  });

  it('temporary password expired → signed out (server too), login with that message', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('TEMP_PASSWORD_EXPIRED', 'x', 403));
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.tempExpired);
    await expect(storage.loadSession()).resolves.toBeNull();
    // The server session is still valid then: end it too (best effort).
    expect(logoutMock).toHaveBeenCalledWith('session-token');
  });

  it('account locked (too many wrong current passwords) → login with the locked message', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('ACCOUNT_LOCKED', 'x', 403));
    await openForcedChange();

    await fill('wrong-temp', GOOD, GOOD);

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.locked);
    await expect(storage.loadSession()).resolves.toBeNull();
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('session ended on the server (401) → login with the sign-in-again message', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('UNAUTHORIZED', 'x', 401));
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.unauthorized);
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it('server not reached → network message, stays', async () => {
    changeMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'));
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);

    expect(await screen.findByRole('alert')).toHaveTextContent(T.network);
    expect(screen).toHavePathname('/change-password');
  });

  it('pressing twice while sending → one request', async () => {
    let resolve!: () => void;
    changeMock.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    await openForcedChange();

    await fill(TEMP, GOOD, GOOD);
    await waitFor(() => expect(changeMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: T.submit })).toBeBusy();
    await fireEvent.press(screen.getByRole('button', { name: T.submit }));

    expect(changeMock).toHaveBeenCalledTimes(1);
    resolve();
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('logout → server logout, back to login', async () => {
    await openForcedChange();

    await fireEvent.press(screen.getByRole('button', { name: T.logout }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(logoutMock).toHaveBeenCalledWith('session-token');
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('not signed in → login', async () => {
    await renderRouter(appRoutes, { initialUrl: '/change-password' });

    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('normal session may open it (later S-18), without the temporary-password notice', async () => {
    await storage.saveSession(staffSession);

    await renderRouter(appRoutes, { initialUrl: '/change-password' });

    expect(await screen.findByLabelText(T.current)).toBeTruthy();
    expect(screen.queryByText(T.requiredNotice)).toBeNull();
  });
});
