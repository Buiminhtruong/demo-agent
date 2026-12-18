import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, getHealth, login, logout, resendMfa, verifyMfa } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { appRoutes, challengeFor, managerSession } from '../test-utils/auth-app';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    getHealth: jest.fn(),
    login: jest.fn(),
    verifyMfa: jest.fn(),
    resendMfa: jest.fn(),
    logout: jest.fn(),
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
const verifyMock = verifyMfa as jest.MockedFunction<typeof verifyMfa>;
const resendMock = resendMfa as jest.MockedFunction<typeof resendMfa>;
const logoutMock = logout as jest.MockedFunction<typeof logout>;
const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

const T = {
  heading: '確認コードを入力',
  sent: '登録済みのメールアドレス（k***@aiai-cc.co.jp）に6桁の確認コードを送信しました。',
  code: '確認コード',
  remember: 'この端末を30日間記憶する',
  submit: '確認',
  resend: 'コードを再送信',
  resent: '確認コードを再送信しました。',
  invalid: '確認コードが正しくないか、有効期限が切れています。',
  expired: '確認コードの有効期限が切れました。もう一度ログインしてください。',
  locked:
    'ログインの失敗が続いたため、アカウントがロックされました。施設長にお問い合わせください。',
  tooSoon: 'しばらく待ってから、確認コードを再送信してください。',
  unavailable: '現在サービスを利用できません。しばらくしてから再度お試しください。',
  backToLogin: 'ログイン画面に戻る',
};

/** Logs in as a manager (code required) and lands on the code screen. */
async function openVerify(resendInSeconds = 60) {
  loginMock.mockResolvedValueOnce(challengeFor(Date.now(), resendInSeconds));
  await renderRouter(appRoutes, { initialUrl: '/login' });
  await fireEvent.changeText(await screen.findByLabelText('職員番号'), 'T-FAC-01');
  await fireEvent.changeText(screen.getByLabelText('パスワード'), 'Secret#123');
  await fireEvent.press(screen.getByRole('button', { name: 'ログイン' }));
  await waitFor(() => expect(screen).toHavePathname('/verify'));
  await screen.findByText(T.heading);
}

const codeInput = () => screen.getByLabelText(T.code);
// The boxes are hidden from screen readers (the input carries the code), so include hidden elements.
const box = (i: number) => screen.getByTestId(`code-box-${i}`, { includeHiddenElements: true });
const submitButton = () => screen.getByRole('button', { name: T.submit });

describe('S-02 two-step code screen', () => {
  beforeEach(() => {
    // mockReset (not clear) also drops queued mockResolvedValueOnce values of a failed test.
    for (const m of [loginMock, verifyMock, resendMock, logoutMock, getHealthMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
    logoutMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows heading, masked email, 6 boxes, remember box ticked, confirm button and resend link', async () => {
    await openVerify();

    expect(screen.getByText(T.heading)).toBeTruthy();
    expect(screen.getByText(T.sent)).toBeTruthy();
    expect(screen.getAllByTestId(/^code-box-\d$/, { includeHiddenElements: true })).toHaveLength(6);
    const remember = screen.getByRole('checkbox', { name: T.remember });
    expect(remember).toBeChecked();
    expect(submitButton()).toBeTruthy();
    expect(screen.getByRole('link', { name: T.resend })).toBeTruthy();
  });

  it('the code input uses the one-time-code number keyboard', async () => {
    await openVerify();

    expect(codeInput().props.keyboardType).toBe('number-pad');
    expect(codeInput().props.textContentType).toBe('oneTimeCode');
    expect(codeInput().props.autoComplete).toBe('one-time-code');
    // Longer than 6 so a pasted "482 913" is not cut before the space is dropped.
    expect(codeInput().props.maxLength).toBe(12);
  });

  it('confirm stays disabled with 5 digits and does nothing; 6 digits enable it', async () => {
    await openVerify();

    await fireEvent.changeText(codeInput(), '12345');
    expect(submitButton()).toBeDisabled();
    await fireEvent.press(submitButton());
    expect(verifyMock).not.toHaveBeenCalled();

    await fireEvent.changeText(codeInput(), '123456');
    expect(submitButton()).toBeEnabled();
  });

  it('accepts digits only and shows them in the boxes', async () => {
    await openVerify();

    await fireEvent.changeText(codeInput(), '1a2-3 ');

    expect(codeInput().props.value).toBe('123');
    expect(box(0)).toHaveTextContent('1');
    expect(box(2)).toHaveTextContent('3');
    expect(box(3)).toHaveTextContent('');
  });

  it('pasting a formatted or full-width code keeps its 6 digits', async () => {
    await openVerify();

    await fireEvent.changeText(codeInput(), '482 913');
    expect(codeInput().props.value).toBe('482913');

    await fireEvent.changeText(codeInput(), '４８２９１３');
    expect(codeInput().props.value).toBe('482913');

    await fireEvent.changeText(codeInput(), '12345678');
    expect(codeInput().props.value).toBe('123456');
  });

  it('typing 6 digits does not send by itself', async () => {
    await openVerify();

    await fireEvent.changeText(codeInput(), '482913');

    expect(verifyMock).not.toHaveBeenCalled();
  });

  it('right code with "remember" → device token and session stored, home screen', async () => {
    verifyMock.mockResolvedValue({
      ...managerSession,
      trustedDeviceToken: 'remembered-token',
      trustedDeviceExpiresAt: '2027-01-17T00:00:00.000Z',
    });
    await openVerify();

    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(verifyMock).toHaveBeenCalledWith({
      challengeId: 'challenge-1',
      code: '482913',
      rememberDevice: true,
      device: expect.any(String),
    });
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('remembered-token');
    await expect(storage.loadSession()).resolves.toEqual(managerSession);
  });

  it('unticking "remember" → rememberDevice false, no device token stored', async () => {
    verifyMock.mockResolvedValue(managerSession);
    await openVerify();

    await fireEvent.press(screen.getByRole('checkbox', { name: T.remember }));
    expect(screen.getByRole('checkbox', { name: T.remember })).not.toBeChecked();
    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(verifyMock.mock.calls[0][0]).toMatchObject({ rememberDevice: false });
    await expect(storage.loadTrustedDeviceToken()).resolves.toBeNull();
  });

  it('passwordChangeRequired after the code → change-password screen', async () => {
    verifyMock.mockResolvedValue({ ...managerSession, passwordChangeRequired: true });
    await openVerify();

    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());

    await waitFor(() => expect(screen).toHavePathname('/change-password'));
  });

  it('wrong code → red message, the 6 boxes are emptied, stays on the screen', async () => {
    verifyMock.mockRejectedValue(new ApiRequestError('MFA_CODE_INVALID', 'x', 401));
    await openVerify();

    await fireEvent.changeText(codeInput(), '000000');
    await fireEvent.press(submitButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(T.invalid);
    expect(codeInput().props.value).toBe('');
    expect(submitButton()).toBeDisabled();
    expect(screen).toHavePathname('/verify');
  });

  it('typing again hides the error', async () => {
    verifyMock.mockRejectedValue(new ApiRequestError('MFA_CODE_INVALID', 'x', 401));
    await openVerify();
    await fireEvent.changeText(codeInput(), '000000');
    await fireEvent.press(submitButton());
    await screen.findByRole('alert');

    await fireEvent.changeText(codeInput(), '1');

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('challenge expired → back to login with the expiry message', async () => {
    verifyMock.mockRejectedValue(new ApiRequestError('MFA_CHALLENGE_EXPIRED', 'x', 401));
    await openVerify();

    await fireEvent.changeText(codeInput(), '000000');
    await fireEvent.press(submitButton());

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.expired);
  });

  it('account locked meanwhile → back to login with the locked message', async () => {
    verifyMock.mockRejectedValue(new ApiRequestError('ACCOUNT_LOCKED', 'x', 403));
    await openVerify();

    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.locked);
  });

  it('server error → message on the screen, code kept for a retry', async () => {
    verifyMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'x', 503));
    await openVerify();

    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(T.unavailable);
    expect(codeInput().props.value).toBe('482913');
  });

  it('pressing confirm twice → one request', async () => {
    let resolve!: (v: typeof managerSession) => void;
    verifyMock.mockReturnValue(new Promise((r) => (resolve = r)));
    await openVerify();
    await fireEvent.changeText(codeInput(), '482913');

    await fireEvent.press(submitButton());
    await waitFor(() => expect(verifyMock).toHaveBeenCalledTimes(1));
    await fireEvent.press(submitButton());
    await fireEvent(codeInput(), 'submitEditing');

    expect(verifyMock).toHaveBeenCalledTimes(1);
    resolve(managerSession);
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('resend is locked until resendAvailableAt, with the seconds left; then it sends', async () => {
    const start = new Date('2026-12-18T01:00:00.000Z').getTime();
    jest.useFakeTimers({ now: start });
    resendMock.mockResolvedValue(challengeFor(start + 60_000));
    await openVerify(60);
    // waitFor advances fake timers while it polls: measure from the real fake "now".
    const resendAt = start + 60_000;
    const advanceTo = (time: number) => act(() => jest.advanceTimersByTimeAsync(time - Date.now()));

    expect(screen.getByRole('link', { name: T.resend })).toBeDisabled();
    const left = Math.ceil((resendAt - Date.now()) / 1000);
    expect(left).toBeGreaterThan(50);
    expect(screen.getByText(`${left}秒後に再送信できます`)).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: T.resend }));
    expect(resendMock).not.toHaveBeenCalled();

    await advanceTo(resendAt - 1_000);
    expect(screen.getByText('1秒後に再送信できます')).toBeTruthy();
    expect(screen.getByRole('link', { name: T.resend })).toBeDisabled();

    await advanceTo(resendAt);
    expect(screen.getByRole('link', { name: T.resend })).toBeEnabled();
    expect(screen.queryByText(/秒後に再送信できます/)).toBeNull();

    await fireEvent.press(screen.getByRole('link', { name: T.resend }));

    expect(await screen.findByText(T.resent)).toBeTruthy();
    expect(resendMock).toHaveBeenCalledWith({ challengeId: 'challenge-1' });
    // The new code starts a new 60-second wait.
    expect(screen.getByRole('link', { name: T.resend })).toBeDisabled();
  });

  it('device clock 5 minutes behind the server → resend waits 60 seconds at most', async () => {
    const start = new Date('2026-12-18T01:00:00.000Z').getTime();
    jest.useFakeTimers({ now: start });
    // The server's "60 s from its now" reads as 6 minutes ahead on this device's clock.
    await openVerify(6 * 60);

    expect(screen.getByRole('link', { name: T.resend })).toBeDisabled();
    expect(screen.queryByText(/^(\d{3,})秒後に再送信できます$/)).toBeNull();
    await act(() => jest.advanceTimersByTimeAsync(61_000));
    expect(screen.getByRole('link', { name: T.resend })).toBeEnabled();
  });

  it('resend too soon (server) → the error text and the lock moves to the server time', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T01:00:00.000Z') });
    resendMock.mockRejectedValue(
      new ApiRequestError('MFA_RESEND_TOO_SOON', 'x', 429, {
        resendAvailableAt: '2026-12-18T01:00:30.000Z',
      }),
    );
    await openVerify(0);

    await fireEvent.press(screen.getByRole('link', { name: T.resend }));

    expect(await screen.findByRole('alert')).toHaveTextContent(T.tooSoon);
    expect(screen.getByRole('link', { name: T.resend })).toBeDisabled();
    const left = Math.ceil((Date.parse('2026-12-18T01:00:30.000Z') - Date.now()) / 1000);
    expect(left).toBeGreaterThan(20);
    expect(screen.getByText(`${left}秒後に再送信できます`)).toBeTruthy();
  });

  it('resend after the challenge ended → back to login with the expiry message', async () => {
    resendMock.mockRejectedValue(new ApiRequestError('MFA_CHALLENGE_EXPIRED', 'x', 401));
    await openVerify(0);

    await fireEvent.press(screen.getByRole('link', { name: T.resend }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.expired);
  });

  it('back-to-login link drops the challenge → empty login screen; /verify no longer opens', async () => {
    await openVerify();
    await fireEvent.changeText(codeInput(), '482');

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.getByLabelText('職員番号').props.value).toBe('');
    expect(screen.getByLabelText('パスワード').props.value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(verifyMock).not.toHaveBeenCalled();

    // Like the browser Back button: the old code screen cannot come back.
    await act(() => router.push('/verify'));
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.queryByText(T.heading)).toBeNull();
  });

  it('opening /verify without a challenge (page reload) → login', async () => {
    await renderRouter(appRoutes, { initialUrl: '/verify' });

    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('remembered device: after logout, the next login sends the token and skips the code', async () => {
    verifyMock.mockResolvedValue({ ...managerSession, trustedDeviceToken: 'remembered-token' });
    await openVerify();
    await fireEvent.changeText(codeInput(), '482913');
    await fireEvent.press(submitButton());
    await waitFor(() => expect(screen).toHavePathname('/'));

    await fireEvent.press(await screen.findByRole('button', { name: 'ログアウト' }));
    await waitFor(() => expect(screen).toHavePathname('/login'));

    // The server accepts the remembered device: a session at once.
    loginMock.mockResolvedValueOnce(managerSession);
    await fireEvent.changeText(screen.getByLabelText('職員番号'), 'T-FAC-01');
    await fireEvent.changeText(screen.getByLabelText('パスワード'), 'Secret#123');
    await fireEvent.press(screen.getByRole('button', { name: 'ログイン' }));

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(loginMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ trustedDeviceToken: 'remembered-token' }),
    );
    expect(screen.queryByText(T.heading)).toBeNull();
  });
});
