import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, confirmPasswordReset, getHealth } from '../src/api/client';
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
  title: 'パスワード再設定',
  newPassword: '新しいパスワード',
  confirmPassword: '新しいパスワード（確認）',
  submit: '変更する',
  policyHint: '8文字以上で、英小文字・英大文字・数字・記号のうち3種類以上を含めてください。',
  mismatch: '新しいパスワードが一致しません。',
  tooWeak:
    'このパスワードは使用できません。8文字以上で、英小文字・英大文字・数字・記号のうち3種類以上を含めてください。過去に使ったパスワードや推測されやすいパスワードも使用できません。',
  invalidLink:
    'このリンクは無効か、有効期限が切れています。もう一度パスワード再設定をお申し込みください。',
  success: 'パスワードを変更しました。',
  openLinkAgain: 'メールに記載されたリンクをもう一度開いてください。',
  backToLogin: 'ログイン画面に戻る',
  newRequired: '新しいパスワードを入力してください',
  confirmRequired: '新しいパスワード（確認）を入力してください',
  network: '通信エラーが発生しました。ネットワーク接続をご確認ください。',
};

const GOOD = 'NewPass#2026';

async function openReset(url = '/reset-password?token=reset-token-1') {
  await renderRouter(appRoutes, { initialUrl: url });
  await screen.findByRole('header', { name: T.title });
}

const submitButton = () => screen.getByRole('button', { name: T.submit });

async function fill(newPassword: string, confirm: string) {
  await fireEvent.changeText(screen.getByLabelText(T.newPassword), newPassword);
  await fireEvent.changeText(screen.getByLabelText(T.confirmPassword), confirm);
  await fireEvent.press(submitButton());
}

describe('reset-password screen (link of the reset email)', () => {
  beforeEach(() => {
    for (const m of [confirmMock, getHealthMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
  });

  it('shows title, two hidden password fields, the policy hint and the change button', async () => {
    await openReset();

    expect(screen.getByLabelText(T.newPassword).props.secureTextEntry).toBe(true);
    expect(screen.getByLabelText(T.confirmPassword).props.secureTextEntry).toBe(true);
    expect(screen.getByText(T.policyHint)).toBeTruthy();
    expect(submitButton()).toBeTruthy();
  });

  it('the token leaves the URL as soon as it is read; the form stays and still sends it', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();

    await waitFor(() => expect(screen).toHaveSearchParams({}));
    expect(screen).toHavePathname('/reset-password');
    expect(screen.queryByText(T.invalidLink)).toBeNull();
    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.success)).toBeTruthy();
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ token: 'reset-token-1' }));
  });

  it('leaving by back-to-login: the token is not in the URL any more', async () => {
    await openReset();
    await waitFor(() => expect(screen).toHaveSearchParams({}));

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen).toHaveSearchParams({});
  });

  it('success with a session saved on this device → that session is cleared locally', async () => {
    await storage.saveSession(staffSession);
    confirmMock.mockResolvedValue(undefined);
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.success)).toBeTruthy();
    await expect(storage.loadSession()).resolves.toBeNull();
    expect(screen).toHavePathname('/reset-password');
  });

  it('no token in the link (e.g. page reloaded) → open-the-link-again message and links, no form', async () => {
    await openReset('/reset-password');

    expect(screen.getByText(T.openLinkAgain)).toBeTruthy();
    expect(screen.queryByText(T.invalidLink)).toBeNull();
    expect(screen.queryByLabelText(T.newPassword)).toBeNull();
    expect(screen.getByRole('link', { name: T.title })).toBeTruthy();

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));
    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('empty fields → an error under each, no API call', async () => {
    await openReset();

    await fireEvent.press(submitButton());

    expect(screen.getByText(T.newRequired)).toBeTruthy();
    expect(screen.getByText(T.confirmRequired)).toBeTruthy();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('the two fields differ → mismatch message, no API call', async () => {
    await openReset();

    await fill(GOOD, 'NewPass#2027');

    expect(screen.getByText(T.mismatch)).toBeTruthy();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('7 characters → too-weak message, no API call', async () => {
    await openReset();

    await fill('Pass#12', 'Pass#12');

    expect(screen.getByText(T.tooWeak)).toBeTruthy();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('a pasted 129-character password is not cut: too-weak message, no API call', async () => {
    await openReset();
    const long = `Aa1#${'x'.repeat(125)}`;

    await fill(long, long);

    expect(screen.getByLabelText(T.newPassword).props.value).toBe(long);
    expect(screen.getByLabelText(T.newPassword).props.maxLength).toBeUndefined();
    expect(screen.getByLabelText(T.confirmPassword).props.maxLength).toBeUndefined();
    expect(screen.getByText(T.tooWeak)).toBeTruthy();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('8 characters of only 2 kinds → too-weak message, no API call', async () => {
    await openReset();

    await fill('password1', 'password1');

    expect(screen.getByText(T.tooWeak)).toBeTruthy();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('after a local error the link still works: a valid password is sent', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();
    await fill('Pass#12', 'Pass#12');

    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.success)).toBeTruthy();
    expect(screen.queryByText(T.tooWeak)).toBeNull();
  });

  it('valid password → confirm with the token, success screen, token gone from the URL', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.success)).toBeTruthy();
    expect(confirmMock).toHaveBeenCalledWith({
      token: 'reset-token-1',
      newPassword: GOOD,
      device: expect.any(String),
    });
    expect(screen.queryByLabelText(T.newPassword)).toBeNull();
    expect(screen).toHavePathname('/reset-password');
    expect(screen).toHaveSearchParams({});
    // Nothing about the token is kept on the device.
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('success → the back-to-login button opens the login screen', async () => {
    confirmMock.mockResolvedValue(undefined);
    await openReset();
    await fill(GOOD, GOOD);
    await screen.findByText(T.success);

    await fireEvent.press(screen.getByRole('button', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('used or expired link (RESET_TOKEN_INVALID) → message and a link to ask for a new one', async () => {
    confirmMock.mockRejectedValue(new ApiRequestError('RESET_TOKEN_INVALID', 'x', 400));
    await openReset();

    await fill(GOOD, GOOD);

    expect(await screen.findByText(T.invalidLink)).toBeTruthy();
    expect(screen.queryByLabelText(T.newPassword)).toBeNull();
    expect(screen).toHaveSearchParams({});
    expect(screen.queryByText(T.openLinkAgain)).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: T.title }));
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
    expect(await screen.findByText(T.success)).toBeTruthy();
  });
});
