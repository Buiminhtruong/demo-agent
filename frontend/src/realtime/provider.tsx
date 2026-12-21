import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiBaseUrl } from '../api/client';
import { revokedNotice } from '../auth/notices';
import { useAuth } from '../auth/session';
import {
  createRealtimeClient,
  type ConnectFn,
  type RealtimeListenable,
  type RealtimePayloadOf,
  type RealtimeStatus,
} from './client';

export interface RealtimeContextValue {
  /** 'off' while signed out (or before the temporary password is changed). */
  status: RealtimeStatus | 'off';
  /** Listens to an event of the signed-in user; returns the unsubscribe function. */
  subscribe<E extends RealtimeListenable>(
    event: E,
    handler: (payload: RealtimePayloadOf<E>) => void,
  ): () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

type AnyHandler = (payload: unknown) => void;

export interface RealtimeProviderProps {
  children: ReactNode;
  /** socket.io-client `io` (tests). */
  connect?: ConnectFn;
}

/**
 * Keeps one realtime connection while signed in (inside AuthProvider). When the server ends the
 * session, the app signs out on this device and the login screen explains why.
 */
export function RealtimeProvider({ children, connect }: RealtimeProviderProps) {
  const { session, signOut } = useAuth();
  const token = session && !session.passwordChangeRequired ? session.token : null;
  const [status, setStatus] = useState<RealtimeStatus | 'off'>('off');
  const handlers = useRef(new Map<string, Set<AnyHandler>>());
  // Read inside socket callbacks: always the latest values, without reconnecting.
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    if (!token) {
      setStatus('off');
      return;
    }
    const client = createRealtimeClient({
      url: apiBaseUrl(),
      token,
      connect,
      onStatus: setStatus,
      onEvent: (event, payload) => {
        handlers.current.get(event)?.forEach((h) => {
          try {
            h(payload);
          } catch {
            // One screen's bug must not stop the others.
          }
        });
      },
      onRevoked: (reason) => {
        // Already signed out (or signed in again with another token): nothing to undo.
        if (tokenRef.current !== token) return;
        void signOutRef.current({ localOnly: true, notice: revokedNotice(reason) });
      },
    });
    return () => {
      client.close();
      setStatus('off');
    };
  }, [token, connect]);

  const subscribe = useCallback<RealtimeContextValue['subscribe']>((event, handler) => {
    const map = handlers.current;
    if (!map.has(event)) map.set(event, new Set());
    const set = map.get(event)!;
    const h = handler as AnyHandler;
    set.add(h);
    return () => {
      set.delete(h);
    };
  }, []);

  const value = useMemo<RealtimeContextValue>(() => ({ status, subscribe }), [status, subscribe]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime must be used inside RealtimeProvider');
  return ctx;
}
