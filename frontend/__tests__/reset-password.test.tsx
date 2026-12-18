import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, confirmPasswordReset, getHealth } from '../src/api/client';
import type { createMemoryStorage } from '../src/auth/memory-storage';
import { authStorage } from '../src/auth/storage';
import { colors } from '../src/ui/theme';
import { appRoutes, staffSession } from '../test-utils/auth-app';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    getHealth: jest.fn(),
    login: jest.fn(),
    logout: jest.fn(),
    requestPasswordReset: jest.fn(),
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

const confirmMock = confirmPasswordReset as jest.MockedFunction<typeof confirmPasswordReset>;
const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

const T = {
  title: '新しいパスワードの設定',
  description:
    'アカウントの新しいパスワードを入力してください。設定後、すべての端末でログアウトされます。',
  newPassword: '新しいパスワード',
  confirmPassword: '新しいパスワード（確認）',
  submit: 'パスワードを設定',
  show: '表示',
  hide: '隠す',
  ruleLength: '8〜128文字',
  ruleKinds: (n: number) => `英小文字・英大文字・数字・記号のうち3種類以上（現在 ${n} 種類）`,
  match: '✓ 一致',
  mismatch: '新しいパスワードが一致しません。',
  tooWeak:
    'このパスワードは使用できません。8文字以上で、英小文字・英大文字・数字・記号のうち3種類以上を含めてください。過去に使ったパスワードや推測されやすいパスワードも使用できません。',
  invalidTitle: 'リンクが無効です',
  invalidText:
    'リンクの有効期限（60分）が切れたか、すでに使用されたか、アカウントが利用できません。',
  resend: 'リンクを再送信',
  openLinkAgain: 'メールに記載されたリンクをもう一度開いてください。',
  backToLogin: 'ログイン画面に戻る',
  done: 'パスワードを再設定しました。ログインしてください。',
  loginButton: 'ログイン',
  network: '通信エラーが発生しました。ネットワーク接続をご確認ください。',
};

const GOOD = 'NewPass#2026';

async function openReset(url = '/reset-password?token=reset-token-1') {
  await renderRouter(appRoutes, { initialUrl: url });
  await screen.findByRole('header', { name: T.title });
}

const submitButton = () => screen.getByRole('button', { name: T.submit });

async function type(newPassword: string, confirm: string) {
  await fireEvent.changeText(screen.getByLabelText(T.newPassword), newPassword);
  await fireEvent.changeText(screen.getByLabelText(T.confirmPassword), confirm);
}

async function fill(newPassword: string, confirm: string) {
  await type(newPassword, confirm);
  await fireEvent.press(submitButton());
}

/** Login screen after a successful reset: green banner at the top. */
async function expectLoginWithBanner() {
  await waitFor(() => expect(screen).toHavePathname('/login'));
  const banner = await screen.findByTestId('notice-banner');
  expect(within(banner).getByText(T.done)).toBeTruthy();
  expect(banner).toHaveStyle({ backgroundColor: colors.success });
}

describe('S-03b set a new password (link of the reset email)', () => {
  beforeEach(() => {
    for (const m of [confirmMock, getHealthMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
  });

  it('shows title, description, two hidden fields with show buttons, rules, a disabled button and back-to-login', async () => {
    await openReset();

    expect(screen.getByText(T.description)).toBeTruthy();
    expect(screen.getByLabelText(T.newPassword).props.secureTextEntry).toBe(true);
    expect(screen.getByLabelText(T.confirmPassword).props.secureTextEntry).toBe(true);
    expect(screen.getAllByRole('button', { name: T.show })).toHaveLength(2);
    expect(screen.getByText(T.ruleLength)).toHaveStyle({ color: colors.textMuted });
    expect(screen.getByText(T.ruleKinds(0))).toHaveStyle({ color: colors.textMuted });
    expect(screen.getByText('英小文字 – · 英大文字 – · 数字 – · 記号 –')).toBeTruthy();
    expect(screen.queryByText(T.match)).toBeNull();
    expect(submitButton()).toBeDisabled();
    expect(screen.getByRole('link', { name: T.backToLogin })).toBeTruthy();
  });

  it('show button reveals the typed password, hide button masks it again', async () => {
    await openReset();
    await fireEvent.changeText(screen.getByLabelText(T.newPassword), GOOD);

    await fireEvent.press(screen.getAllByRole('button', { name: T.show })[0]);

    expect(screen.getByLabelText(T.newPassword).props.secureTextEntry).toBe(false);
    expect(screen.getByLabelText(T.confirmPassword).props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: T.hide }));
    expect(screen.getByLabelText(T.newPassword).props.secureTextEntry).toBe(true);
  });

  it('rules update while typing: grey when unmet, green ✓ when met, with the kind count', async () => {
    await openReset();

    await fireEvent.changeText(screen.getByLabelText(T.newPassword), 'abc');
    expect(screen.getByText(T.ruleLength)).toHaveStyle({ color: colors.textMuted });
    expect(screen.getByText(T.ruleKinds(1))).toHaveStyle({ color: colors.textMuted });
    expect(within(screen.getByTestId('rule-length')).getByText('○')).toBeTruthy();
    expect(screen.getByText('英小文字 ✓ · 英大文字 – · 数字 – · 記号 –')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText(T.newPassword), GOOD);
    expect(screen.getByText(T.ruleLength)).toHaveStyle({ color: colors.success });
    expect(screen.getByText(T.ruleKinds(4))).toHaveStyle({ color: colors.success });
    expect(within(screen.getByTestId('rule-length')).getByText('✓')).toBeTruthy();
    expect(within(screen.getByTestId('rule-kinds')).getByText('✓')).toBeTruthy();
    expect(screen.getByText('英小文字 ✓ · 英大文字 ✓ · 数字 ✓ · 記号 ✓')).toBeTruthy();
  });

  it('confirm field: green ✓ match when equal, red mismatch under it when different', async () => {
    await openReset();

    await type(GOOD, GOOD);
    expect(screen.getByText(T.match)).toHaveStyle({ color: colors.success });
    expect(screen.queryByText(T.mismatch)).toBeNull();

    await fireEvent.changeText(screen.getByLabelText(T.confirmPassword), `${GOOD}x`);
    expect(screen.getByText(T.mismatch)).toHaveStyle({ color: colors.error });
    expect(screen.getByLabelText(T.confirmPassword)).toHaveStyle({ borderColor: colors.error });
    expect(screen.queryByText(T.match)).toBeNull();
    expect(submitButton()).toBeDisabled();
  });

  it('empty confirm field → neither match nor mismatch, button disabled', async () => {
    await openReset();

    await type(GOOD, '');

    expect(screen.queryByText(T.match)).toBeNull();
    expect(screen.queryByText(T.mismatch)).toBeNull();
    expect(submitButton()).toBeDisabled();
  });

  it.each([
    ['7 characters', 'Pass#12'],
    ['8 characters of only 2 kinds', 'password1'],
  ])('%s → button stays disabled, no API call', async (_label, value) => {
    await openReset();

    await fill(value, value);

    expect(submitButton()).toBeDisabled();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('a pasted 129-character password is not cut: length rule unmet, button disabled', async () => {
    await openReset();
    const long = `Aa1#${'x'.repeat(125)}`;

    await fill(long, long);

    expect(screen.getByLabelText(T.newPassword).props.value).toBe(long);
    expect(screen.getByLabelText(T.newPassword).props.maxLength).toBeUndefined();
    expect(screen.getByLabelText(T.confirmPassword).props.maxLength).toBeUndefined();
    expect(screen.getByText(T.ruleLength)).toHaveStyle({ color: colors.textMuted });
    expect(submitButton()).toBeDisabled();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('enter key on the confirm field while the form is invalid → no API call', async () => {
    await openReset();
    await type('Pass#12', 'Pass#12');

    await fireEvent(screen.getByLabelText(T.confirmPassword), 'submitEditing');

    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('valid password → confirm with the token, then login with the green banner; token gone from the URL', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();
    await waitFor(() => expect(screen).toHavePathname('/reset-password'));
    await waitFor(() => expect(screen).toHaveSearchParams({}));

    await type(GOOD, GOOD);
    expect(submitButton()).toBeEnabled();
    await fireEvent.press(submitButton());

    expect(confirmMock).toHaveBeenCalledWith({
      token: 'reset-token-1',
      newPassword: GOOD,
      device: expect.any(String),
    });
    await expectLoginWithBanner();
    expect(screen).toHaveSearchParams({});
    // Nothing about the token is kept on the device.
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('success with a session saved on this device → that session is cleared, login with the banner', async () => {
    await storage.saveSession(staffSession);
    confirmMock.mockResolvedValue(undefined);
    await openReset();

    await fill(GOOD, GOOD);

    await expectLoginWithBanner();
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('the banner leaves once the user signs in again', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();
    await fill(GOOD, GOOD);
    await expectLoginWithBanner();

    await fireEvent.press(screen.getByRole('button', { name: T.loginButton }));

    expect(screen.queryByTestId('notice-banner')).toBeNull();
  });

  it('leaving by back-to-login: the token is not in the URL any more, no banner', async () => {
    await openReset();
    await waitFor(() => expect(screen).toHaveSearchParams({}));

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen).toHaveSearchParams({});
    expect(screen.queryByTestId('notice-banner')).toBeNull();
  });

  it('no token in the link (e.g. page reloaded) → invalid-link layout with the open-the-link-again text, no form', async () => {
    await renderRouter(appRoutes, { initialUrl: '/reset-password' });

    expect(await screen.findByTestId('link-invalid-icon')).toBeTruthy();
    expect(screen.getByRole('header', { name: T.invalidTitle })).toBeTruthy();
    expect(screen.getByText(T.openLinkAgain)).toBeTruthy();
    expect(screen.queryByText(T.invalidText)).toBeNull();
    expect(screen.queryByLabelText(T.newPassword)).toBeNull();

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('no token → resend-link button opens the forgot-password screen', async () => {
    await renderRouter(appRoutes, { initialUrl: '/reset-password' });

    await fireEvent.press(await screen.findByRole('button', { name: T.resend }));

    await waitFor(() => expect(screen).toHavePathname('/forgot-password'));
  });

  it('used or expired link (RESET_TOKEN_INVALID) → red icon, title, reason and resend-link button', async () => {
    confirmMock.mockRejectedValue(new ApiRequestError('RESET_TOKEN_INVALID', 'x', 400));
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByRole('header', { name: T.invalidTitle })).toBeTruthy();
    expect(screen.getByTestId('link-invalid-icon')).toHaveStyle({
      backgroundColor: colors.errorBackground,
    });
    expect(screen.getByText(T.invalidText)).toBeTruthy();
    expect(screen.queryByText(T.openLinkAgain)).toBeNull();
    expect(screen.queryByLabelText(T.newPassword)).toBeNull();
    expect(screen).toHaveSearchParams({});
    await fireEvent.press(screen.getByRole('button', { name: T.resend }));
    await waitFor(() => expect(screen).toHavePathname('/forgot-password'));
  });

  it('PASSWORD_TOO_WEAK from the server (history, dictionary) → too-weak message, form kept', async () => {
    confirmMock.mockRejectedValue(new ApiRequestError('PASSWORD_TOO_WEAK', 'x', 400));
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.tooWeak)).toBeTruthy();
    expect(screen.getByLabelText(T.newPassword)).toBeTruthy();
  });

  it('server not reached → the network message, form kept', async () => {
    confirmMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'));
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByRole('alert')).toHaveTextContent(T.network);
    expect(screen.getByLabelText(T.newPassword)).toBeTruthy();
  });

  it('pressing twice while sending → one request', async () => {
    let resolve!: () => void;
    confirmMock.mockReturnValue(new Promise<void>((r) => (resolve = r)));
    await openReset();

    await fill(GOOD, GOOD);
    await waitFor(() => expect(confirmMock).toHaveBeenCalledTimes(1));
    expect(submitButton()).toBeBusy();
    await fireEvent.press(submitButton());

    expect(confirmMock).toHaveBeenCalledTimes(1);
    resolve();
    await expectLoginWithBanner();
  });
});
