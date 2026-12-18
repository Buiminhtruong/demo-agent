import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, getHealth, requestPasswordReset } from '../src/api/client';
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
  };
});

jest.mock('../src/auth/storage', () => {
  const actual = jest.requireActual('../src/auth/storage');
  const { createMemoryStorage } = jest.requireActual('../src/auth/memory-storage');
  return { ...actual, authStorage: createMemoryStorage() };
});

// The first router render of a file compiles many modules: slow on a busy machine.
jest.setTimeout(30_000);

const requestMock = requestPasswordReset as jest.MockedFunction<typeof requestPasswordReset>;
const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;
const storage = authStorage as ReturnType<typeof createMemoryStorage>;

const T = {
  title: 'パスワード再設定',
  description:
    '職員番号を入力してください。登録済みのメールアドレスに再設定用のリンクをお送りします。',
  employeeCode: '職員番号',
  submit: '再設定メールを送信',
  noEmailHint: 'メールアドレスを登録していない場合は、施設長に再設定を依頼してください。',
  backToLogin: 'ログイン画面に戻る',
  sent: '再設定用のメールを送信しました。メールをご確認ください。',
  codeRequired: '職員番号を入力してください',
  network: '通信エラーが発生しました。ネットワーク接続をご確認ください。',
  unavailable: '現在サービスを利用できません。しばらくしてから再度お試しください。',
};

async function openForgot() {
  await renderRouter(appRoutes, { initialUrl: '/forgot-password' });
  await screen.findByLabelText(T.employeeCode);
}

const submitButton = () => screen.getByRole('button', { name: T.submit });

async function submitCode(code: string) {
  await fireEvent.changeText(screen.getByLabelText(T.employeeCode), code);
  await fireEvent.press(submitButton());
}

describe('S-03 forgot-password screen', () => {
  beforeEach(() => {
    for (const m of [requestMock, getHealthMock]) m.mockReset();
    storage.reset();
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });
  });

  it('shows title, description, employee code field, send button, no-email hint and back link', async () => {
    await openForgot();

    expect(screen.getByText(T.title)).toBeTruthy();
    expect(screen.getByText(T.description)).toBeTruthy();
    expect(screen.getByText(T.employeeCode)).toBeTruthy();
    expect(submitButton()).toBeTruthy();
    expect(screen.getByTestId('no-email-hint')).toHaveTextContent(T.noEmailHint);
    expect(screen.getByRole('link', { name: T.backToLogin })).toBeTruthy();
    expect(screen.getByLabelText(T.employeeCode).props.placeholder).toBe('例: aiai-01234');
    expect(screen.queryByText(T.sent)).toBeNull();
  });

  it('empty employee code → error under the field, no API call, no sent message', async () => {
    await openForgot();

    await fireEvent.press(submitButton());

    expect(screen.getByText(T.codeRequired)).toBeTruthy();
    expect(screen.queryByText(T.sent)).toBeNull();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('spaces only count as empty', async () => {
    await openForgot();

    await submitCode('   ');

    expect(screen.getByText(T.codeRequired)).toBeTruthy();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('typing hides the field error', async () => {
    await openForgot();
    await fireEvent.press(submitButton());

    await fireEvent.changeText(screen.getByLabelText(T.employeeCode), 'T');

    expect(screen.queryByText(T.codeRequired)).toBeNull();
  });

  it('sends the trimmed employee code and device; 202 → the sent message, stays on the screen', async () => {
    requestMock.mockResolvedValue({ accepted: true });
    await openForgot();

    await submitCode(' T-STAFF-01 ');

    expect(await screen.findByText(T.sent)).toBeTruthy();
    expect(requestMock).toHaveBeenCalledWith({
      employeeCode: 'T-STAFF-01',
      device: expect.any(String),
    });
    expect(screen).toHavePathname('/forgot-password');
    expect(screen.getByLabelText(T.employeeCode).props.value).toBe(' T-STAFF-01 ');
  });

  it('sending again right away still calls the API (the server drops repeats itself)', async () => {
    requestMock.mockResolvedValue({ accepted: true });
    await openForgot();
    await submitCode('T-STAFF-01');
    await screen.findByText(T.sent);

    await fireEvent.press(submitButton());

    await waitFor(() => expect(requestMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(T.sent)).toBeTruthy();
  });

  it('pressing twice while sending → one request, button busy', async () => {
    let resolve!: (v: { accepted: true }) => void;
    requestMock.mockReturnValue(new Promise((r) => (resolve = r)));
    await openForgot();

    await submitCode('T-STAFF-01');
    await waitFor(() => expect(requestMock).toHaveBeenCalledTimes(1));
    expect(submitButton()).toBeBusy();

    await fireEvent.press(submitButton());
    await fireEvent(screen.getByLabelText(T.employeeCode), 'submitEditing');

    expect(requestMock).toHaveBeenCalledTimes(1);
    resolve({ accepted: true });
    expect(await screen.findByText(T.sent)).toBeTruthy();
  });

  it('server not reached → the network message, no sent message', async () => {
    requestMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'));
    await openForgot();

    await submitCode('T-STAFF-01');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.network);
    expect(screen.queryByText(T.sent)).toBeNull();
  });

  it('server unavailable (503) → the service-unavailable message', async () => {
    requestMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'x', 503));
    await openForgot();

    await submitCode('T-STAFF-01');

    expect(await screen.findByRole('alert')).toHaveTextContent(T.unavailable);
  });

  it('back link → login screen', async () => {
    await openForgot();

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
  });

  it('from the login link and back: the login screen is shown again', async () => {
    await renderRouter(appRoutes, { initialUrl: '/login' });
    await fireEvent.press(await screen.findByRole('link', { name: 'パスワードをお忘れの方' }));
    await waitFor(() => expect(screen).toHavePathname('/forgot-password'));

    await fireEvent.press(screen.getByRole('link', { name: T.backToLogin }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.getByRole('button', { name: 'ログイン' })).toBeTruthy();
  });

  it('already signed in → goes to the home screen', async () => {
    await storage.saveSession(staffSession);

    await renderRouter(appRoutes, { initialUrl: '/forgot-password' });

    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(requestMock).not.toHaveBeenCalled();
  });
});
