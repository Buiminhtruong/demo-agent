import * as SecureStore from 'expo-secure-store';
import { createMemoryStorage } from './memory-storage';
import {
  createNativeStorage,
  createWebStorage,
  SESSION_KEY,
  TRUSTED_DEVICE_KEY,
  type Session,
} from './storage';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    deleteItemAsync: jest.fn(async (k: string) => {
      store.delete(k);
    }),
    __store: store,
  };
});

const session: Session = {
  token: 'session-token',
  expiresAt: '2026-12-19T00:00:00.000Z',
  user: { id: 'u1', employeeCode: 'T-STAFF-01', name: 'Staff', displayName: null, role: 'staff' },
  passwordChangeRequired: false,
};

/** Minimal Web Storage stand-in. */
function fakeWebStore(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

describe('web storage', () => {
  it('keeps the session in sessionStorage only (closing the browser signs out)', async () => {
    const sessionStore = fakeWebStore();
    const localStore = fakeWebStore();
    const storage = createWebStorage(
      () => sessionStore,
      () => localStore,
    );

    await storage.saveSession(session);

    expect(JSON.parse(sessionStore.data.get(SESSION_KEY) ?? 'null')).toEqual(session);
    expect(localStore.data.size).toBe(0);
    await expect(storage.loadSession()).resolves.toEqual(session);
  });

  it('keeps the remembered-device token in localStorage only', async () => {
    const sessionStore = fakeWebStore();
    const localStore = fakeWebStore();
    const storage = createWebStorage(
      () => sessionStore,
      () => localStore,
    );

    await storage.saveTrustedDeviceToken('device-token');

    expect(localStore.data.get(TRUSTED_DEVICE_KEY)).toBe('device-token');
    expect(sessionStore.data.size).toBe(0);
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('device-token');
  });

  it('clearSession removes the session but keeps the device token', async () => {
    const sessionStore = fakeWebStore();
    const localStore = fakeWebStore();
    const storage = createWebStorage(
      () => sessionStore,
      () => localStore,
    );
    await storage.saveSession(session);
    await storage.saveTrustedDeviceToken('device-token');

    await storage.clearSession();

    await expect(storage.loadSession()).resolves.toBeNull();
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('device-token');
  });

  it('returns null for a broken or incomplete stored session', async () => {
    const sessionStore = fakeWebStore();
    const storage = createWebStorage(
      () => sessionStore,
      () => fakeWebStore(),
    );

    sessionStore.data.set(SESSION_KEY, '{not json');
    await expect(storage.loadSession()).resolves.toBeNull();
    sessionStore.data.set(SESSION_KEY, JSON.stringify({ token: 'x' }));
    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('works without Web Storage (blocked by the browser): nothing is kept, nothing throws', async () => {
    const storage = createWebStorage(
      () => {
        throw new Error('SecurityError');
      },
      () => undefined,
    );

    await expect(storage.saveSession(session)).resolves.toBeUndefined();
    await expect(storage.saveTrustedDeviceToken('t')).resolves.toBeUndefined();
    await expect(storage.loadSession()).resolves.toBeNull();
    await expect(storage.loadTrustedDeviceToken()).resolves.toBeNull();
    await expect(storage.clearSession()).resolves.toBeUndefined();
  });
});

describe('native storage (expo-secure-store)', () => {
  const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
  });

  it('saves and loads the session through SecureStore', async () => {
    const storage = createNativeStorage(SecureStore);

    await storage.saveSession(session);

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(SESSION_KEY, JSON.stringify(session));
    await expect(storage.loadSession()).resolves.toEqual(session);
  });

  it('saves and loads the device token through SecureStore', async () => {
    const storage = createNativeStorage(SecureStore);

    await storage.saveTrustedDeviceToken('device-token');

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(TRUSTED_DEVICE_KEY, 'device-token');
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('device-token');
  });

  it('clearSession deletes the session key only', async () => {
    const storage = createNativeStorage(SecureStore);
    await storage.saveSession(session);
    await storage.saveTrustedDeviceToken('device-token');

    await storage.clearSession();

    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(SESSION_KEY);
    await expect(storage.loadSession()).resolves.toBeNull();
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('device-token');
  });

  it('a SecureStore read failure is treated as no data', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keystore'));
    const storage = createNativeStorage(SecureStore);

    await expect(storage.loadSession()).resolves.toBeNull();
  });

  it('uses keys SecureStore accepts (letters, digits, ".", "-", "_")', () => {
    expect(SESSION_KEY).toMatch(/^[\w.-]+$/);
    expect(TRUSTED_DEVICE_KEY).toMatch(/^[\w.-]+$/);
  });
});

describe('memory storage (tests, fallback)', () => {
  it('keeps session and device token until cleared', async () => {
    const storage = createMemoryStorage();
    await storage.saveSession(session);
    await storage.saveTrustedDeviceToken('device-token');

    await expect(storage.loadSession()).resolves.toEqual(session);
    await storage.clearSession();
    await expect(storage.loadSession()).resolves.toBeNull();
    await expect(storage.loadTrustedDeviceToken()).resolves.toBe('device-token');
  });
});
