import type { LoginSuccessResponse, MfaChallengeResponse } from '@shisetsu/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import * as api from '../api/client';
import { deviceLabel } from './device';
import { authStorage, type AuthStorage, type Session } from './storage';

/** A two-step challenge waiting for its code. Kept in memory only (never in the URL or storage). */
export interface PendingChallenge {
  challengeId: string;
  maskedEmail: string;
  expiresAt: string;
  resendAvailableAt: string;
}

export type SignInOutcome = { kind: 'session'; session: Session } | { kind: 'mfa' };

export interface SignOutOptions {
  /** i18n key of a message to show on the login screen. */
  notice?: string;
  /** Forget the session on this device only (the server already ended it or refuses it). */
  localOnly?: boolean;
}

export interface AuthContextValue {
  /** false until the stored session has been read. */
  ready: boolean;
  session: Session | null;
  challenge: PendingChallenge | null;
  /** i18n key of a message for the next screen (login: code expired; home: password changed). */
  notice: string | null;
  signIn(employeeCode: string, password: string): Promise<SignInOutcome>;
  verifyCode(code: string, rememberDevice: boolean): Promise<Session>;
  resendCode(): Promise<PendingChallenge>;
  /** Drops the challenge (back to login), optionally with a message to show there. */
  leaveChallenge(notice?: string): void;
  clearNotice(): void;
  /** Ends the session on the server (best effort, unless `localOnly`) and forgets it locally. */
  signOut(options?: SignOutOptions): Promise<void>;
  /**
   * Changes the signed-in user's password. On success the session no longer requires a change
   * and `notice` holds the success message for the home screen. Errors are thrown as is.
   */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Only the session fields: device-token fields of a verify response are stored apart. */
function sessionOf(res: LoginSuccessResponse): Session {
  return {
    token: res.token,
    expiresAt: res.expiresAt,
    user: res.user,
    passwordChangeRequired: res.passwordChangeRequired,
  };
}

function challengeOf(res: MfaChallengeResponse): PendingChallenge {
  return {
    challengeId: res.challengeId,
    maskedEmail: res.maskedEmail,
    expiresAt: res.expiresAt,
    resendAvailableAt: res.resendAvailableAt,
  };
}

function isExpired(session: Session, now: Date): boolean {
  const end = Date.parse(session.expiresAt);
  return Number.isNaN(end) || end <= now.getTime();
}

export interface AuthProviderProps {
  children: ReactNode;
  storage?: AuthStorage;
  /** Clock (tests). */
  now?: () => Date;
}

export function AuthProvider({
  children,
  storage = authStorage,
  now = () => new Date(),
}: AuthProviderProps) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [challenge, setChallenge] = useState<PendingChallenge | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const stored = await storage.loadSession();
      if (stored && isExpired(stored, now())) {
        await storage.clearSession();
        if (active) setReady(true);
        return;
      }
      if (active) {
        setSession(stored);
        setReady(true);
      }
    })();
    return () => {
      active = false;
    };
    // Read once on start; `now` is a clock, not data.
  }, [storage]);

  const startSession = useCallback(
    async (res: LoginSuccessResponse): Promise<Session> => {
      const s = sessionOf(res);
      await storage.saveSession(s);
      setChallenge(null);
      setNotice(null);
      setSession(s);
      return s;
    },
    [storage],
  );

  const signIn = useCallback(
    async (employeeCode: string, password: string): Promise<SignInOutcome> => {
      const trustedDeviceToken = await storage.loadTrustedDeviceToken();
      const res = await api.login({
        employeeCode,
        password,
        device: deviceLabel(),
        ...(trustedDeviceToken ? { trustedDeviceToken } : {}),
      });
      if ('mfaRequired' in res && res.mfaRequired) {
        setNotice(null);
        setChallenge(challengeOf(res));
        return { kind: 'mfa' };
      }
      return { kind: 'session', session: await startSession(res as LoginSuccessResponse) };
    },
    [storage, startSession],
  );

  const verifyCode = useCallback(
    async (code: string, rememberDevice: boolean): Promise<Session> => {
      if (!challenge) throw new Error('No pending two-step challenge');
      const res = await api.verifyMfa({
        challengeId: challenge.challengeId,
        code,
        rememberDevice,
        device: deviceLabel(),
      });
      if (rememberDevice && res.trustedDeviceToken) {
        await storage.saveTrustedDeviceToken(res.trustedDeviceToken);
      }
      return startSession(res);
    },
    [challenge, storage, startSession],
  );

  const resendCode = useCallback(async (): Promise<PendingChallenge> => {
    if (!challenge) throw new Error('No pending two-step challenge');
    const next = challengeOf(await api.resendMfa({ challengeId: challenge.challengeId }));
    setChallenge(next);
    return next;
  }, [challenge]);

  const leaveChallenge = useCallback((message?: string) => {
    setChallenge(null);
    setNotice(message ?? null);
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const signOut = useCallback(
    async (options: SignOutOptions = {}) => {
      const current = session;
      if (current && !options.localOnly) {
        try {
          await api.logout(current.token);
        } catch {
          // Offline or session already ended: forgetting it locally is what matters.
        }
      }
      await storage.clearSession();
      setNotice(options.notice ?? null);
      setSession(null);
    },
    [session, storage],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!session) throw new Error('No session');
      await api.changePassword(session.token, {
        currentPassword,
        newPassword,
        device: deviceLabel(),
      });
      const next: Session = { ...session, passwordChangeRequired: false };
      await storage.saveSession(next);
      setNotice('auth.changePassword.success');
      setSession(next);
    },
    [session, storage],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      session,
      challenge,
      notice,
      signIn,
      verifyCode,
      resendCode,
      leaveChallenge,
      clearNotice,
      signOut,
      changePassword,
    }),
    [
      ready,
      session,
      challenge,
      notice,
      signIn,
      verifyCode,
      resendCode,
      leaveChallenge,
      clearNotice,
      signOut,
      changePassword,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
