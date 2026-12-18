import type { LoginSuccessResponse } from '@shisetsu/shared';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** A signed-in session as returned by the server (token + user). */
export type Session = LoginSuccessResponse;

/**
 * Where the app keeps login data.
 * - session: the bearer token and user;
 * - trusted device token: returned after "remember this device", sent with the next login.
 * Implementations never throw: unreadable data counts as none.
 */
export interface AuthStorage {
  loadSession(): Promise<Session | null>;
  saveSession(session: Session): Promise<void>;
  clearSession(): Promise<void>;
  loadTrustedDeviceToken(): Promise<string | null>;
  saveTrustedDeviceToken(token: string): Promise<void>;
}

/** Key names valid for SecureStore (letters, digits, ".", "-", "_"). */
export const SESSION_KEY = 'shisetsu.session';
export const TRUSTED_DEVICE_KEY = 'shisetsu.trustedDevice';

/** Parses a stored session; anything incomplete is ignored. */
export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Session> | null;
    if (
      v &&
      typeof v.token === 'string' &&
      typeof v.expiresAt === 'string' &&
      v.user !== null &&
      typeof v.user === 'object' &&
      typeof v.user.id === 'string' &&
      typeof v.passwordChangeRequired === 'boolean'
    ) {
      return v as Session;
    }
  } catch {
    // Broken JSON: treated as no session.
  }
  return null;
}

type WebStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Runs `fn` on the store; a missing or blocked store (private mode, policy) gives `fallback`. */
function withStore<T>(get: () => WebStore | undefined, fallback: T, fn: (s: WebStore) => T): T {
  try {
    const store = get();
    return store ? fn(store) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Web: the session lives in sessionStorage (closing the browser signs out, as wanted on shared
 * PCs); the remembered-device token lives in localStorage (kept for its 30 days).
 */
export function createWebStorage(
  sessionStore: () => WebStore | undefined,
  deviceStore: () => WebStore | undefined,
): AuthStorage {
  return {
    loadSession: async () =>
      withStore(sessionStore, null, (s) => parseSession(s.getItem(SESSION_KEY))),
    saveSession: async (session) =>
      withStore(sessionStore, undefined, (s) => s.setItem(SESSION_KEY, JSON.stringify(session))),
    clearSession: async () => withStore(sessionStore, undefined, (s) => s.removeItem(SESSION_KEY)),
    loadTrustedDeviceToken: async () =>
      withStore(deviceStore, null, (s) => s.getItem(TRUSTED_DEVICE_KEY)),
    saveTrustedDeviceToken: async (token) =>
      withStore(deviceStore, undefined, (s) => s.setItem(TRUSTED_DEVICE_KEY, token)),
  };
}

type SecureStoreLike = Pick<
  typeof SecureStore,
  'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'
>;

async function safely<T>(fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/** iOS / Android: both values in the OS keychain / keystore. */
export function createNativeStorage(secure: SecureStoreLike): AuthStorage {
  return {
    loadSession: () =>
      safely(null, async () => parseSession(await secure.getItemAsync(SESSION_KEY))),
    saveSession: (session) =>
      safely(undefined, () => secure.setItemAsync(SESSION_KEY, JSON.stringify(session))),
    clearSession: () => safely(undefined, () => secure.deleteItemAsync(SESSION_KEY)),
    loadTrustedDeviceToken: () => safely(null, () => secure.getItemAsync(TRUSTED_DEVICE_KEY)),
    saveTrustedDeviceToken: (token) =>
      safely(undefined, () => secure.setItemAsync(TRUSTED_DEVICE_KEY, token)),
  };
}

/** The storage of the running platform. */
export const authStorage: AuthStorage =
  Platform.OS === 'web'
    ? createWebStorage(
        () => globalThis.sessionStorage,
        () => globalThis.localStorage,
      )
    : createNativeStorage(SecureStore);
