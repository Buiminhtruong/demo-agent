import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { ApiRequestError, login, logout, resendMfa, verifyMfa } from '../api/client';
import { createMemoryStorage } from './memory-storage';
import { AuthProvider, useAuth } from './session';
import type { Session } from './storage';

jest.mock('../api/client', () => {
  const actual = jest.requireActual('../api/client');
  return {
    ...actual,
    login: jest.fn(),
    verifyMfa: jest.fn(),
    resendMfa: jest.fn(),
    logout: jest.fn(),
  };
});

const loginMock = login as jest.MockedFunction<typeof login>;
const verifyMock = verifyMfa as jest.MockedFunction<typeof verifyMfa>;
const resendMock = resendMfa as jest.MockedFunction<typeof resendMfa>;
const logoutMock = logout as jest.MockedFunction<typeof logout>;

const NOW = new Date('2026-12-18T01:00:00.000Z');

const session: Session = {
  token: 'session-token',
  expiresAt: '2026-12-19T01:00:00.000Z',
  user: {
    id: 'u1',
    employeeCode: 'T-FAC-01',
    name: 'Fac',
    displayName: null,
    role: 'facility_manager',
  },
  passwordChangeRequired: false,
};

const challenge = {
  mfaRequired: true as const,
  challengeId: 'ch-1',
  maskedEmail: 'k***@example.com',
  expiresAt: '2026-12-18T01:10:00.000Z',
  resendAvailableAt: '2026-12-18T01:01:00.000Z',
};

async function setup(storage = createMemoryStorage()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthProvider storage={storage} now={() => NOW}>
      {children}
    </AuthProvider>
  );
  return { storage, ...(await renderHook(() => useAuth(), { wrapper })) };
}

describe('AuthProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('restores a stored session on start', async () => {
    const storage = createMemoryStorage();
    await storage.saveSession(session);

    const { result } = await setup(storage);

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.session).toEqual(session);
  });

  it('drops a stored session that has expired', async () => {
    const storage = createMemoryStorage();
    await storage.saveSession({ ...session, expiresAt: '2026-12-18T00:59:59.000Z' });

    const { result } = await setup(storage);

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.session).toBeNull();
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('signIn sends the stored device token and the platform label', async () => {
    const storage = createMemoryStorage();
    await storage.saveTrustedDeviceToken('device-token');
    loginMock.mockResolvedValue(session);
    const { result } = await setup(storage);
    await waitFor(() => expect(result.current.ready).toBe(true));

    await act(async () => {
      await result.current.signIn('T-FAC-01', 'pw');
    });

    expect(loginMock).toHaveBeenCalledWith({
      employeeCode: 'T-FAC-01',
      password: 'pw',
      device: expect.any(String),
      trustedDeviceToken: 'device-token',
    });
    expect(result.current.session).toEqual(session);
    await expect(storage.loadSession()).resolves.toEqual(session);
  });

  it('signIn with a challenge keeps it in memory only (no session stored)', async () => {
    loginMock.mockResolvedValue(challenge);
    const { result, storage } = await setup();
    await waitFor(() => expect(result.current.ready).toBe(true));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.signIn('T-FAC-01', 'pw');
    });

    expect(outcome).toEqual({ kind: 'mfa' });
    expect(result.current.challenge).toEqual({
      challengeId: 'ch-1',
      maskedEmail: 'k***@example.com',
      expiresAt: '2026-12-18T01:10:00.000Z',
      resendAvailableAt: '2026-12-18T01:01:00.000Z',
    });
    expect(result.current.session).toBeNull();
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('verifyCode with remember stores the device token and the session', async () => {
    loginMock.mockResolvedValue(challenge);
    verifyMock.mockResolvedValue({ ...session, trustedDeviceToken: 'new-device' });
    const { result, storage } = await setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.signIn('T-FAC-01', 'pw');
    });

    await act(async () => {
      await result.current.verifyCode('123456', true);
    });

    expect(verifyMock).toHaveBeenCalledWith({
      challengeId: 'ch-1',
      code: '123456',
      rememberDevice: true,
      device: expect.any(String),
    });
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('new-device');
    await expect(storage.loadSession()).resolves.toEqual({ ...session });
    expect(result.current.challenge).toBeNull();
  });

  it('verifyCode stores only the session fields, never the device token inside the session', async () => {
    loginMock.mockResolvedValue(challenge);
    verifyMock.mockResolvedValue({
      ...session,
      trustedDeviceToken: 'new-device',
      trustedDeviceExpiresAt: '2027-01-17T01:00:00.000Z',
    });
    const { result, storage } = await setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.signIn('T-FAC-01', 'pw');
    });
    await act(async () => {
      await result.current.verifyCode('123456', true);
    });

    const stored = await storage.loadSession();
    expect(stored).not.toHaveProperty('trustedDeviceToken');
    expect(stored).not.toHaveProperty('trustedDeviceExpiresAt');
  });

  it('resendCode updates the challenge times', async () => {
    loginMock.mockResolvedValue(challenge);
    resendMock.mockResolvedValue({ ...challenge, resendAvailableAt: '2026-12-18T01:02:00.000Z' });
    const { result } = await setup();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      await result.current.signIn('T-FAC-01', 'pw');
    });

    await act(async () => {
      await result.current.resendCode();
    });

    expect(resendMock).toHaveBeenCalledWith({ challengeId: 'ch-1' });
    expect(result.current.challenge?.resendAvailableAt).toBe('2026-12-18T01:02:00.000Z');
  });

  it('signOut clears the local session even when the server call fails', async () => {
    const storage = createMemoryStorage();
    await storage.saveSession(session);
    logoutMock.mockRejectedValue(new ApiRequestError('SERVICE_UNAVAILABLE', 'down'));
    const { result } = await setup(storage);
    await waitFor(() => expect(result.current.session).not.toBeNull());

    await act(async () => {
      await result.current.signOut();
    });

    expect(logoutMock).toHaveBeenCalledWith('session-token');
    expect(result.current.session).toBeNull();
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('useAuth outside the provider throws', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(renderHook(() => useAuth())).rejects.toThrow('AuthProvider');
    } finally {
      spy.mockRestore();
    }
  });
});
