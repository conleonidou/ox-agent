import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { errorMessage } from '../lib/api';
import { initials } from '../lib/format';
import { passkeysAvailable } from '../lib/passkey';
import { can, ROLE_LABEL, type Role } from '../lib/types';
import { useData } from '../state/data';
import { useSession, useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, FieldError, Note } from '../ui/common';
import { Drawer, Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';
import { THEME_LABEL, useTheme } from '../ui/theme';
import { PrivacyExplainer } from './Privacy';

/** Layout for signed-out and setup screens. */
export function AuthFrame({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · OX Merchant Portal`;
  }, [title]);
  return (
    <main id="main" className="auth" tabIndex={-1}>
      <div className={wide ? 'auth-card wide stack' : 'auth-card stack'}>{children}</div>
    </main>
  );
}

type ShellApi = { requireUnlocked: (then?: () => void) => void; openPrivacy: () => void };
const ShellContext = createContext<ShellApi | null>(null);
/** `requireUnlocked(then)` runs `then` straight away when unlocked, otherwise after the person unlocks. */
export const useShell = () => {
  const u = useContext(ShellContext);
  if (!u) throw new Error('useShell outside Shell');
  return u;
};

/** Four places, phone-first (redesign item 3). Campaigns live inside Offers; compliance under Settings. */
const NAV: { to: string; label: string; icon: IconName; allowed: (r: Role) => boolean }[] = [
  { to: '/', label: 'Home', icon: 'home', allowed: () => true },
  { to: '/customers', label: 'Customers', icon: 'users', allowed: can.readLeads },
  { to: '/offers', label: 'Offers', icon: 'tag', allowed: can.readLeads },
  { to: '/settings', label: 'Settings', icon: 'gear', allowed: () => true },
];

const focusMainHeading = () => document.querySelector<HTMLElement>('#main h1')?.focus();

export function Shell() {
  const user = useUser();
  const { signOut } = useSession();
  const vault = useVault();
  const data = useData();
  const { toast } = useFeedback();
  const { theme, cycle } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [unlockThen, setUnlockThen] = useState<{ then?: () => void } | null>(null);
  const [drawer, setDrawer] = useState<'privacy' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const acctRef = useRef<HTMLButtonElement>(null);

  const requireUnlocked = useCallback(
    (then?: () => void) => {
      if (vault.unlocked) then?.();
      else setUnlockThen({ then });
    },
    [vault.unlocked],
  );
  const openPrivacy = useCallback(() => setDrawer('privacy'), []);

  // Route changes move focus to the new page's heading (or keep it where the change happened).
  const previous = useRef(location.pathname);
  useEffect(() => {
    const from = previous.current;
    const to = location.pathname;
    previous.current = to;
    if (from === to) return;
    requestAnimationFrame(() => {
      let target: HTMLElement | null = null;
      if (/^\/customers\/[^/]+$/.test(to)) target = document.getElementById('thread-h');
      else if (to === '/customers' && /^\/customers\/[^/]+$/.test(from)) target = document.querySelector<HTMLElement>(`#customerList a[href="${from}"]`);
      else if (/^\/offers(\/campaigns|\/templates)?$/.test(to) && /^\/offers(\/campaigns|\/templates)?$/.test(from)) target = document.querySelector<HTMLElement>('.tabs a[aria-current="page"]');
      if (!target) {
        window.scrollTo(0, 0);
        target = document.querySelector<HTMLElement>('#main h1');
      }
      target?.focus();
    });
  }, [location.pathname]);

  // The account menu closes on Escape, an outside click, or when focus leaves it.
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !acctRef.current?.contains(t)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        acctRef.current?.focus();
      }
    };
    document.addEventListener('click', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', esc);
    menuRef.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  const toggleLock = () => {
    if (vault.unlocked) {
      vault.lock();
      toast('Inbox locked. Customers’ messages stay hidden until someone unlocks it.', 'lock');
    } else requireUnlocked();
  };

  const doSignOut = async () => {
    setMenuOpen(false);
    vault.lock();
    await signOut();
    navigate('/sign-in', { replace: true });
    toast('Signed out. Your inbox is locked on this device.', 'lock');
  };

  const partnerName = data.partner?.displayName ?? 'OX Merchant Portal';

  return (
    <ShellContext.Provider value={{ requireUnlocked, openPrivacy }}>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <div className="app">
        <aside className="sidebar" aria-label="Sidebar">
          <Link className="brand" to="/">
            <span className="logo" aria-hidden="true">
              OX
            </span>
            <span>
              <span className="brand-name">{partnerName}</span>
              <br />
              <span className="brand-sub">OX Merchant Portal</span>
            </span>
          </Link>
          <MainNav role={user.role} variant="side" />
          {can.checkCodes(user.role) ? (
            <Link className="btn btn-primary btn-block" to="/offers/check">
              <Icon name="ticket" />
              Check a code
            </Link>
          ) : null}
          <div className="nav-foot">
            <button type="button" className="btn btn-outline btn-block" onClick={openPrivacy}>
              <Icon name="shield" />
              How privacy works
            </button>
          </div>
        </aside>
        <div className="content">
          <header className="topbar">
            <Link className="mob-brand brand" to="/">
              <span className="logo" aria-hidden="true">
                OX
              </span>
              <span className="mob-name">{partnerName}</span>
            </Link>
            <div className="topbar-spacer" />
            <button
              type="button"
              className={vault.unlocked ? 'lock-chip' : 'lock-chip locked'}
              aria-label={vault.unlocked ? 'Inbox unlocked. Lock now' : 'Inbox locked. Unlock'}
              onClick={toggleLock}
              data-testid="lock-chip"
            >
              <Icon name={vault.unlocked ? 'unlock' : 'lock'} size="sm" />
              <span aria-hidden="true">{vault.unlocked ? 'Lock' : 'Unlock'}</span>
            </button>
            <button type="button" className="icon-btn plain hide-xs" aria-label="How privacy works" onClick={openPrivacy}>
              <Icon name="shield" />
            </button>
            <button
              type="button"
              className="icon-btn plain"
              aria-label={`Theme: ${THEME_LABEL[theme]}. Change theme`}
              data-testid="theme-btn"
              onClick={() => {
                const next = cycle();
                toast(`Theme: ${THEME_LABEL[next]}`, next === 'dark' ? 'moon' : next === 'light' ? 'sun' : 'contrast', 2500);
              }}
            >
              <Icon name={theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'contrast'} />
            </button>
            <button
              type="button"
              ref={acctRef}
              className="icon-btn"
              aria-controls="acctMenu"
              aria-expanded={menuOpen}
              aria-label={`${initials(user.displayName)}, account menu`}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {initials(user.displayName)}
            </button>
            <div className="menu-pop" id="acctMenu" ref={menuRef} hidden={!menuOpen}>
              <div className="acct-head">
                <div className="fw-650">{user.displayName}</div>
                <div className="small muted">
                  {ROLE_LABEL[user.role]} · {user.email}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  openPrivacy();
                }}
              >
                <Icon name="shield" />
                How privacy works
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  if (location.pathname === '/settings') focusMainHeading();
                  else navigate('/settings');
                }}
              >
                <Icon name="gear" />
                Settings
              </button>
              <button type="button" onClick={() => void doSignOut()}>
                <Icon name="logout" />
                Sign out
              </button>
            </div>
          </header>
          <main id="main" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>
      <MainNav role={user.role} variant="tabs" />

      {drawer === 'privacy' ? (
        <Drawer side="right" labelledBy="privacy-title" onClose={() => setDrawer(null)}>
          <PrivacyExplainer onClose={() => setDrawer(null)} />
        </Drawer>
      ) : null}
      {unlockThen ? (
        <UnlockDialog
          onCancel={() => setUnlockThen(null)}
          onUnlocked={() => {
            const then = unlockThen.then;
            setUnlockThen(null);
            toast('Inbox unlocked on this device.', 'unlock');
            then?.();
          }}
        />
      ) : null}
    </ShellContext.Provider>
  );
}

function MainNav({ role, variant }: { role: Role; variant: 'side' | 'tabs' }) {
  const { overview } = useData();
  const location = useLocation();
  const fresh = overview?.newLeads ?? 0;
  return (
    <nav className={variant === 'side' ? 'nav' : 'tabbar'} aria-label="Main">
      {NAV.filter((n) => n.allowed(role)).map((n) => {
        return (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            onClick={() => {
              // Activating the page you're on causes no navigation, so move focus to its heading.
              if (location.pathname === n.to) requestAnimationFrame(focusMainHeading);
            }}
          >
            <span className="nav-ic">
              <Icon name={n.icon} />
              {n.to === '/customers' && fresh > 0 ? (
                <span className="count" aria-hidden="true">
                  {fresh}
                </span>
              ) : null}
            </span>
            <span className="nav-label">{n.label}</span>
            {n.to === '/customers' && fresh > 0 ? <span className="sr-only">, {fresh} new</span> : null}
          </NavLink>
        );
      })}
    </nav>
  );
}

/**
 * Unlock, one tap (redesign item 1): with the person's passkey when they have access; the backup
 * password and the lost-access route are behind "Other ways to unlock".
 */
function UnlockDialog({ onCancel, onUnlocked }: { onCancel: () => void; onUnlocked: () => void }) {
  const vault = useVault();
  const user = useUser();
  const { usedPasskey } = useSession();
  const navigate = useNavigate();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'pass' | 'passkey'>(null);
  const cancelled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  // Access may have been given since the page loaded (Owner tapped "Give access").
  const { refreshAccess } = vault;
  useEffect(() => {
    void refreshAccess();
  }, [refreshAccess]);

  const passkey = vault.canUsePasskey;
  const waiting = vault.access?.accessKey && vault.access.status === 'WAITING';
  const canSetUp = passkeysAvailable() && !vault.access?.accessKey && usedPasskey;

  const submit = async () => {
    if (!passphrase) {
      setError('Enter the backup password.');
      input.current?.focus();
      return;
    }
    setBusy('pass');
    setError(null);
    try {
      const ok = await vault.unlockWithPassphrase(passphrase);
      if (cancelled.current) {
        if (ok) vault.lock(); // closed while working: stay locked
        return;
      }
      if (ok) onUnlocked();
      else {
        setError('That password doesn’t match. Check for typing mistakes and try again.');
        setBusy(null);
        input.current?.select();
      }
    } catch (e) {
      if (cancelled.current) return;
      setError(`Your inbox couldn’t be unlocked right now. ${errorMessage(e)}`);
      setBusy(null);
    }
  };

  const withPasskey = async (setUp: boolean) => {
    setBusy('passkey');
    setPasskeyError(null);
    try {
      const r = setUp ? await vault.setUpPasskeyUnlock() : await vault.unlockWithPasskey();
      if (cancelled.current) {
        if (r === 'OK') vault.lock();
        return;
      }
      if (r === 'OK') return onUnlocked();
      setPasskeyError(
        r === 'CANCELLED'
          ? 'The passkey request was cancelled. Try again.'
          : r === 'WAITING'
            ? user.role === 'OWNER'
              ? 'Your passkey is ready. Unlock once with the backup password, and your passkey works from then on.'
              : 'Your passkey is ready. The Owner now needs to give you access: ask them to open the portal and tap “Give access”.'
            : r === 'NO_PRF'
              ? 'This device or browser can’t unlock with a passkey. Use the backup password below.'
              : r === 'NO_PASSKEY'
                ? 'This passkey isn’t set up to unlock the inbox. Use the backup password below.'
                : 'Your passkey couldn’t unlock the inbox. Use the backup password below, or ask the Owner to give you access again.',
      );
      setBusy(null);
    } catch (e) {
      if (cancelled.current) return;
      setPasskeyError(errorMessage(e));
      setBusy(null);
    }
  };

  return (
    <Modal
      title="Unlock your inbox"
      subtitle="Customers’ messages stay locked so that only your team can read them, not OX."
      onClose={onCancel}
      onSubmit={() => void submit()}
      busy={busy !== null}
      footer={
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
      }
    >
      {passkey ? (
        <div className="stack-sm">
          <BusyButton type="button" className="btn btn-primary btn-lg btn-block" id="unlock-passkey" busy={busy === 'passkey'} busyLabel="Waiting for your passkey…" onClick={() => void withPasskey(false)}>
            <Icon name="key" />
            Unlock with passkey
          </BusyButton>
          <p className="hint center">Use your face, fingerprint or screen lock, as when you sign in.</p>
        </div>
      ) : waiting ? (
        <Note icon="clock" role="status">
          <strong>Waiting for access.</strong> {user.role === 'OWNER' ? 'Unlock once with the backup password below; your passkey then works every time.' : 'Ask the Owner to open the portal and tap “Give access”. You can then unlock with your passkey.'}
        </Note>
      ) : canSetUp ? (
        <div className="stack-sm">
          <BusyButton type="button" className="btn btn-primary btn-lg btn-block" busy={busy === 'passkey'} busyLabel="Waiting for your passkey…" onClick={() => void withPasskey(true)}>
            <Icon name="key" />
            Use my passkey to unlock
          </BusyButton>
          <p className="hint center">Sets up one-tap unlock for you on this device.</p>
        </div>
      ) : null}
      {passkeyError ? (
        <Note icon="info" role="alert">
          {passkeyError}
        </Note>
      ) : null}
      <details className="help-details unlock-other" open={!passkey && !canSetUp}>
        <summary>Other ways to unlock</summary>
        <div className="stack mt-8">
          <div className="field">
            <label htmlFor="unlock-pass">Backup password</label>
            <input
              ref={input}
              id="unlock-pass"
              className="input"
              type="password"
              autoComplete="current-password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              aria-invalid={error ? 'true' : 'false'}
              aria-describedby="unlock-hint unlock-err"
            />
            <span className="hint" id="unlock-hint">
              The password the Owner chose when setting up the portal. It also opens the backup file.
            </span>
            <FieldError id="unlock-err" message={error} />
          </div>
          <BusyButton type="submit" className="btn btn-secondary btn-block" busy={busy === 'pass'} busyLabel="Unlocking…">
            Unlock with password
          </BusyButton>
          <div className="small muted stack-sm">
            <p>
              <strong className="strong-text">Lost access?</strong>{' '}
              {user.role === 'OWNER' ? 'If nobody knows the backup password any more, you can restore from your backup file or start a new inbox key.' : 'Ask your business Owner to give you access again.'}
            </p>
            {user.role === 'OWNER' ? (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  onCancel();
                  navigate('/settings/security#restore');
                }}
              >
                Restore from backup file
              </button>
            ) : null}
          </div>
        </div>
      </details>
    </Modal>
  );
}
