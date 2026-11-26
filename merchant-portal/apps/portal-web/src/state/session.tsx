import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, onSessionLost, setCsrf } from '../lib/api';
import { takePrf, withPrf, type PasskeyPrf } from '../lib/passkey';
import type { AuthState, Me, User } from '../lib/types';

/**
 * Who is signed in (FR-1). Passkeys via WebAuthn; a development sign-in by email exists only when the
 * API says so (`devLogin`). The session is an HttpOnly cookie; the CSRF token is kept in memory only.
 *
 * One sign-in (redesign item 1): passkey sign-in also asks the passkey for its PRF output, which the
 * inbox (state/vault.tsx) uses to unlock straight away. The output is taken out of the response
 * before it is posted, held in memory until the inbox has used it once, then wiped.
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
  /** The PRF output from the latest passkey sign-in, handed over once (then forgotten here). */
  takePasskeyPrf: () => PasskeyPrf | null;
  /** True when the latest sign-in used a passkey (not development sign-in). */
  usedPasskey: boolean;
};

type Options<T> = { challengeId: string; options: T; prfSalt?: string };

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
  const [usedPasskey, setUsedPasskey] = useState(false);
  const prf = useRef<PasskeyPrf | null>(null);
  const keepPrf = useCallback((p: PasskeyPrf | null) => {
    prf.current?.prfOutput.fill(0);
    prf.current = p;
  }, []);
  const takePasskeyPrf = useCallback(() => {
    const p = prf.current;
    prf.current = null;
    return p;
  }, []);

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
    const { challengeId, options, prfSalt } = await api<Options<Parameters<typeof startAuthentication>[0]['optionsJSON']>>('POST', '/api/auth/login/options');
    const response = await startAuthentication({ optionsJSON: withPrf(options, prfSalt) });
    // The PRF output unlocks the inbox in this browser; it is removed before the response is posted.
    const p = takePrf(response as unknown as { id: string; clientExtensionResults?: Record<string, unknown> });
    try {
      await started(await api<{ csrf: string }>('POST', '/api/auth/login/verify', { challengeId, response }));
    } catch (e) {
      p?.prfOutput.fill(0);
      throw e;
    }
    keepPrf(p);
    setUsedPasskey(true);
  }, [started, keepPrf]);

  const register = useCallback(
    async (input: { displayName: string; email?: string; invite?: string }) => {
      const { challengeId, options, prfSalt } = await api<Options<Parameters<typeof startRegistration>[0]['optionsJSON']>>('POST', '/api/auth/register/options', input);
      const response = await startRegistration({ optionsJSON: withPrf(options, prfSalt) });
      const p = takePrf(response as unknown as { id: string; clientExtensionResults?: Record<string, unknown> });
      try {
        await started(await api<{ csrf: string }>('POST', '/api/auth/register/verify', { challengeId, response }));
      } catch (e) {
        p?.prfOutput.fill(0);
        throw e;
      }
      // Some authenticators report PRF support at registration without an output; the inbox then
      // asks the passkey once more, locally, when it sets up passkey unlock.
      keepPrf(p ?? { credentialId: response.id, prfOutput: new Uint8Array(0) });
      setUsedPasskey(true);
      await loadState();
    },
    [started, loadState, keepPrf],
  );

  const devSignIn = useCallback(
    async (email: string, displayName?: string) => {
      await started(await api<{ csrf: string }>('POST', '/api/auth/dev-login', displayName ? { email, displayName } : { email }));
      keepPrf(null);
      setUsedPasskey(false);
      await loadState();
    },
    [started, loadState, keepPrf],
  );

  const reauthenticate = useCallback(
    async (mode: 'passkey' | 'dev') => {
      if (mode === 'passkey') {
        await signInWithPasskey();
        keepPrf(null); // a confirmation only; the inbox doesn't need it
      } else if (me) await devSignIn(me.user.email);
    },
    [signInWithPasskey, devSignIn, me, keepPrf],
  );

  const signOut = useCallback(async () => {
    try {
      await api('POST', '/api/auth/logout');
    } finally {
      hint.set(false);
      keepPrf(null);
      setCsrf(null);
      setMe(null);
      setEnded(false);
      setStatus('signedOut');
      await loadState();
    }
  }, [loadState, keepPrf]);

  const value = useMemo<Session>(
    () => ({ status, user: me?.user ?? null, authenticatedAt: me?.authenticatedAt ?? 0, authState, ended, refresh, signInWithPasskey, register, devSignIn, reauthenticate, signOut, takePasskeyPrf, usedPasskey }),
    [status, me, authState, ended, refresh, signInWithPasskey, register, devSignIn, reauthenticate, signOut, takePasskeyPrf, usedPasskey],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
