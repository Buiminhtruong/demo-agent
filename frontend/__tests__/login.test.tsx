import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, confirmPasswordReset, getHealth, login } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { colors } from '../src/ui/theme';
import { appRoutes, challengeFor, staffSession } from '../test-utils/auth-app';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    getHealth: jest.fn(),
    login: jest.fn(),
    verifyMfa: jest.fn(),
    resendMfa: jest.fn(),
    logout: jest.fn(),
    confirmPasswordReset: jest.fn(),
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
const confirmMock = confirmPasswordReset as jest.MockedFunction<typeof confirmPasswordReset>;
const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

const T = {
  appName: '施設トーク',
  tagline: 'AIAIグループ職員専用の業務連絡アプリ',
  employeeCode: '職員番号',
  password: 'パスワード',
  submit: 'ログイン',
  forgot: 'パスワードをお忘れの方',
  notice: '私的な利用、および必要のない子どもの個人情報の送信は禁止されています',
  codeRequired: '職員番号を入力してください',
  passwordRequired: 'パスワードを入力してください',
  invalid: '職員番号またはパスワードが正しくありません。',
  locked:
    'ログインの失敗が続いたため、アカウントがロックされました。施設長にお問い合わせください。',
  unavailable: '現在サービスを利用できません。しばらくしてから再度お試しください。',
  network: '通信エラーが発生しました。ネットワーク接続をご確認ください。',
  tempExpired:
    '仮パスワードの有効期限が切れています。施設長に仮パスワードの再発行を依頼してください。',
  resetDone: 'パスワードを再設定しました。ログインしてください。',
};

async function openLogin() {
  await renderRouter(appRoutes, { initialUrl: '/login' });
  await screen.findByLabelText(T.employeeCode);
}

async function fillAndSubmit(code: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText(T.employeeCode), code);
  await fireEvent.changeText(screen.getByLabelText(T.password), password);
  await fireEvent.press(screen.getByRole('button', { name: T.submit }));
}

describe('S-01 login screen', () => {
  beforeEach(() => {
    // mockReset (not clear) also drops queued mockResolvedValueOnce values of a failed test.
    for (const m of [loginMock, getHealthMock, confirmMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
  });

  it('shows the logo, app name, tagline, fields, button, link and the private-use notice', async () => {
    await openLogin();

    expect(screen.getByTestId('app-logo')).toBeTruthy();
    expect(screen.getByText(T.appName)).toBeTruthy();
    expect(screen.getByText(T.tagline)).toBeTruthy();
    expect(screen.getByText(T.employeeCode)).toBeTruthy();
    expect(screen.getByText(T.password)).toBeTruthy();
    expect(screen.getByRole('button', { name: T.submit })).toBeTruthy();
    expect(screen.getByRole('link', { name: T.forgot })).toBeTruthy();
    expect(screen.getByText(T.notice)).toBeTruthy();
    expect(screen.getByLabelText(T.employeeCode).props.placeholder).toBe('例: aiai-01234');
  });

  it('hides the typed password', async () => {
    await openLogin();

    expect(screen.getByLabelText(T.password).props.secureTextEntry).toBe(true);
    expect(screen.getByLabelText(T.employeeCode).props.secureTextEntry).toBeFalsy();
  });

  it('both fields empty → an error under each field, no API call, stays on login', async () => {
    await openLogin();

    await fireEvent.press(screen.getByRole('button', { name: T.submit }));

    expect(screen.getByText(T.codeRequired)).toBeTruthy();
    expect(screen.getByText(T.passwordRequired)).toBeTruthy();
    expect(loginMock).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/login');
  });

  it('only the password empty → only the password error', async () => {
    await openLogin();

    await fillAndSubmit('T-STAFF-01', '');

    expect(screen.getByText(T.passwordRequired)).toBeTruthy();
    expect(screen.queryByText(T.codeRequired)).toBeNull();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('an employee code of spaces only counts as empty', async () => {
    await openLogin();

    await fillAndSubmit('   ', 'pw');

    expect(screen.getByText(T.codeRequired)).toBeTruthy();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('typing in a field hides its error', async () => {
    await openLogin();
    await fireEvent.press(screen.getByRole('button', { name: T.submit }));

    await fireEvent.changeText(screen.getByLabelText(T.employeeCode), 'T');

    expect(screen.queryByText(T.codeRequired)).toBeNull();
    expect(screen.getByText(T.passwordRequired)).toBeTruthy();
  });

  it('right code and password (no two-step) → session stored, home screen', async () => {
    loginMock.mockResolvedValue(staffSession);
    await openLogin();

    await fillAndSubmit(' T-STAFF-01 ', 'Secret#123');

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(loginMock).toHaveBeenCalledWith({
      employeeCode: 'T-STAFF-01',
      password: 'Secret#123',
      device: expect.any(String),
    });
    await expect(storage.loadSession()).resolves.toEqual(staffSession);
    expect(await screen.findByRole('button', { name: 'ログアウト' })).toBeTruthy();
  });

  it('passwordChangeRequired → change-password screen', async () => {
    loginMock.mockResolvedValue({ ...staffSession, passwordChangeRequired: true });
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Temp#123');

    await waitFor(() => expect(screen).toHavePathname('/change-password'));
    expect(screen.getByText('パスワード変更')).toBeTruthy();
  });

  it('mfaRequired → code screen, no session stored', async () => {
    loginMock.mockResolvedValue(challengeFor(Date.now()));
    await openLogin();

    await fillAndSubmit('T-FAC-01', 'Secret#123');

    await waitFor(() => expect(screen).toHavePathname('/verify'));
    expect(screen.getByText('確認コードを入力')).toBeTruthy();
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('wrong password → red message, password cleared, employee code kept', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('INVALID_CREDENTIALS', 'x', 401));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'wrong');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.invalid);
    expect(screen.getByLabelText(T.password).props.value).toBe('');
    expect(screen.getByLabelText(T.employeeCode).props.value).toBe('T-STAFF-01');
    expect(screen).toHavePathname('/login');
  });

  it('typing again hides the error message', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('INVALID_CREDENTIALS', 'x', 401));
    await openLogin();
    await fillAndSubmit('T-STAFF-01', 'wrong');
    await screen.findByRole('alert');

    await fireEvent.changeText(screen.getByLabelText(T.password), 'a');

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('locked account → the locked message, password kept', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('ACCOUNT_LOCKED', 'x', 403));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Secret#123');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.locked);
    expect(screen).toHavePathname('/login');
  });

  it('server unavailable (503) → the service-unavailable message', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'x', 503));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Secret#123');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.unavailable);
  });

  it('server not reached → the network message', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Secret#123');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.network);
  });

  it('expired temporary password → the text of that error code', async () => {
    loginMock.mockRejectedValue(new ApiRequestError('TEMP_PASSWORD_EXPIRED', 'x', 403));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Temp#123');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.tempExpired);
  });

  it('pressing twice while sending → one request, button busy', async () => {
    let resolve!: (v: typeof staffSession) => void;
    loginMock.mockReturnValue(new Promise((r) => (resolve = r)));
    await openLogin();

    await fillAndSubmit('T-STAFF-01', 'Secret#123');
    await waitFor(() => expect(loginMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: T.submit })).toBeBusy();

    await fireEvent.press(screen.getByRole('button', { name: T.submit }));
    await fireEvent(screen.getByLabelText(T.password), 'submitEditing');

    expect(loginMock).toHaveBeenCalledTimes(1);
    resolve(staffSession);
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('sends the remembered-device token saved earlier', async () => {
    await storage.saveTrustedDeviceToken('remembered-token');
    loginMock.mockResolvedValue(staffSession);
    await openLogin();

    await fillAndSubmit('T-FAC-01', 'Secret#123');

    await waitFor(() => expect(loginMock).toHaveBeenCalledTimes(1));
    expect(loginMock.mock.calls[0][0]).toMatchObject({ trustedDeviceToken: 'remembered-token' });
  });

  it('forgot-password link opens its screen', async () => {
    await openLogin();

    await fireEvent.press(screen.getByRole('link', { name: T.forgot }));

    await waitFor(() => expect(screen).toHavePathname('/forgot-password'));
    expect(screen.getByText('パスワード再設定')).toBeTruthy();
  });

  it('after a password reset → green success banner above the logo, no red message', async () => {
    confirmMock.mockResolvedValue(undefined);
    await renderRouter(appRoutes, { initialUrl: '/reset-password?token=reset-token-1' });
    await fireEvent.changeText(await screen.findByLabelText('新しいパスワード'), 'NewPass#2026');
    await fireEvent.changeText(screen.getByLabelText('新しいパスワード（確認）'), 'NewPass#2026');
    await fireEvent.press(screen.getByRole('button', { name: 'パスワードを設定' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    const banner = await screen.findByTestId('notice-banner');
    expect(banner).toHaveStyle({ backgroundColor: colors.success });
    expect(within(banner).getByText(T.resetDone)).toHaveStyle({ color: colors.onPrimary });
    expect(within(banner).getByText('✓')).toBeTruthy();
    expect(screen.queryByRole('alert', { name: T.invalid })).toBeNull();
    expect(screen.getByLabelText(T.employeeCode)).toBeTruthy();
  });

  it('no banner on a plain visit', async () => {
    await openLogin();

    expect(screen.queryByTestId('notice-banner')).toBeNull();
  });

  it('already signed in → goes to the home screen', async () => {
    await storage.saveSession(staffSession);

    await renderRouter(appRoutes, { initialUrl: '/login' });

    await waitFor(() => expect(screen).toHavePathname('/'));
  });
});
