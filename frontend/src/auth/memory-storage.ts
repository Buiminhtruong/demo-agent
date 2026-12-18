import type { AuthStorage, Session } from './storage';

/** In-memory AuthStorage (tests); `reset()` forgets everything. */
export function createMemoryStorage(): AuthStorage & { reset(): void } {
  let session: Session | null = null;
  let deviceToken: string | null = null;
  return {
    loadSession: async () => session,
    saveSession: async (s) => {
      session = s;
    },
    clearSession: async () => {
      session = null;
    },
    loadTrustedDeviceToken: async () => deviceToken,
    saveTrustedDeviceToken: async (t) => {
      deviceToken = t;
    },
    reset: () => {
      session = null;
      deviceToken = null;
    },
  };
}
