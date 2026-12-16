import { render, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { ApiRequestError, getHealth } from '../src/api/client';
import RootLayout from '../app/_layout';
import HomeScreen from '../app/index';

jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return { ...actual, getHealth: jest.fn() };
});

const getHealthMock = getHealth as jest.MockedFunction<typeof getHealth>;

describe('Màn hình đầu (trạng thái máy chủ)', () => {
  beforeEach(() => {
    getHealthMock.mockReset();
  });

  it('hiện tên app và câu "đang kết nối" khi đang gọi', async () => {
    getHealthMock.mockReturnValue(new Promise(() => {}));

    await render(<HomeScreen />);

    expect(screen.getByText('施設トーク')).toBeTruthy();
    expect(screen.getByText('サーバーに接続中…')).toBeTruthy();
    expect(getHealthMock).toHaveBeenCalledTimes(1);
  });

  it('gọi thành công → hiện サーバーに接続しました', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });

    await render(<HomeScreen />);

    expect(await screen.findByText('サーバーに接続しました')).toBeTruthy();
    expect(screen.getByText('施設トーク')).toBeTruthy();
    expect(screen.queryByText('サーバーに接続中…')).toBeNull();
  });

  it('máy chủ lỗi → hiện câu báo lỗi tiếng Nhật', async () => {
    getHealthMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'down', 503));

    await render(<HomeScreen />);

    expect(
      await screen.findByText('サーバーに接続できません。しばらくしてから再度お試しください。'),
    ).toBeTruthy();
    expect(screen.queryByText('サーバーに接続しました')).toBeNull();
  });

  it('cả trang qua router (layout + route "/") → hiện tên app và trạng thái', async () => {
    getHealthMock.mockResolvedValue({ status: 'ok', db: 'up' });

    await renderRouter({ _layout: RootLayout, index: HomeScreen }, { initialUrl: '/' });

    expect(screen).toHavePathname('/');
    expect(await screen.findByText('サーバーに接続しました')).toBeTruthy();
    expect(screen.getByText('施設トーク')).toBeTruthy();
  });
});
