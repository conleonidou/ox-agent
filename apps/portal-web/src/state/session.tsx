import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onSessionLost, setCsrf } from '../lib/api';
import type { AuthState, Me, User } from '../lib/types';

/**
 * Who is signed in (FR-1). Passkeys via WebAuthn; a development sign-in by email exists only when the
 * API says so (`devLogin`). The session is an HttpOnly cookie; the CSRF token is kept in memory only.
 */

type Status = 'loading' | 'signedOut' | 'in';

type Session = {
  status: Status;
  user: User | null;
  authenticatedAt: number;
  authState: AuthState | null;
  /** The server ended the session (expired or signed out elsewhere). */
  ended: boolean;
  refresh: () => Promise<void>;
  signInWithPasskey: () => Promise<void>;
  register: (input: { displayName: string; email?: string; invite?: string }) => Promise<void>;
  devSignIn: (email: string, displayName?: string) => Promise<void>;
  /** A fresh sign-in, for changes that need recent authentication (making someone Owner, Q6). */
  reauthenticate: (mode: 'passkey' | 'dev') => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

/**
 * A "probably signed in" hint, so a signed-out visit doesn't probe /api/me and log a 401. It holds no
 * secret (the session itself is an HttpOnly cookie); a stale hint costs one 401 and is then cleared.
 */
const HINT = 'oxp.signedIn';
const hint = {
  get: () => {
    try {
      return localStorage.getItem(HINT) === '1';
    } catch {
      return true;
    }
  },
  set: (on: boolean) => {
    try {
      if (on) localStorage.setItem(HINT, '1');
      else localStorage.removeItem(HINT);
    } catch {
      // Storage unavailable: the app probes /api/me every time instead.
    }
  },
};
export const useSession = () => {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
};
/** The signed-in user; only for components rendered behind RequireSession. */
export const useUser = () => {
  const { user } = useSession();
  if (!user) throw new Error('useUser without a session');
  return user;
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [ended, setEnded] = useState(false);

  const loadState = useCallback(async () => {
    try {
      setAuthState(await api<AuthState>('GET', '/api/auth/state'));
    } catch {
      setAuthState(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const m = await api<Me>('GET', '/api/me');
      setCsrf(m.csrf);
      setMe(m);
      hint.set(true);
      setStatus('in');
    } catch {
      setCsrf(null);
      setMe(null);
      hint.set(false);
      setStatus('signedOut');
      await loadState();
    }
  }, [loadState]);

  useEffect(() => {
    void loadState();
    if (hint.get()) void refresh();
    else setStatus('signedOut');
  }, [loadState, refresh]);

  useEffect(() => {
    onSessionLost(() => {
      hint.set(false);
      setCsrf(null);
      setMe(null);
      setEnded(true);
      setStatus('signedOut');
    });
    return () => onSessionLost(null);
  }, []);

  const started = useCallback(
    async (r: { csrf: string }) => {
      setCsrf(r.csrf);
      setEnded(false);
      await refresh();
    },
    [refresh],
  );

  const signInWithPasskey = useCallback(async () => {
    const { challengeId, options } = await api<{ challengeId: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('POST', '/api/auth/login/options');
    const response = await startAuthentication({ optionsJSON: options });
    await started(await api<{ csrf: string }>('POST', '/api/auth/login/verify', { challengeId, response }));
  }, [started]);

  const register = useCallback(
    async (input: { displayName: string; email?: string; invite?: string }) => {
      const { challengeId, options } = await api<{ challengeId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('POST', '/api/auth/register/options', input);
      const response = await startRegistration({ optionsJSON: options });
      await started(await api<{ csrf: string }>('POST', '/api/auth/register/verify', { challengeId, response }));
      await loadState();
    },
    [started, loadState],
  );

  const devSignIn = useCallback(
    async (email: string, displayName?: string) => {
      await started(await api<{ csrf: string }>('POST', '/api/auth/dev-login', displayName ? { email, displayName } : { email }));
      await loadState();
    },
    [started, loadState],
  );

  const reauthenticate = useCallback(
    async (mode: 'passkey' | 'dev') => {
      if (mode === 'passkey') await signInWithPasskey();
      else if (me) await devSignIn(me.user.email);
    },
    [signInWithPasskey, devSignIn, me],
  );

  const signOut = useCallback(async () => {
    try {
      await api('POST', '/api/auth/logout');
    } finally {
      hint.set(false);
      setCsrf(null);
      setMe(null);
      setEnded(false);
      setStatus('signedOut');
      await loadState();
    }
  }, [loadState]);

  const value = useMemo<Session>(
    () => ({ status, user: me?.user ?? null, authenticatedAt: me?.authenticatedAt ?? 0, authState, ended, refresh, signInWithPasskey, register, devSignIn, reauthenticate, signOut }),
    [status, me, authState, ended, refresh, signInWithPasskey, register, devSignIn, reauthenticate, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
