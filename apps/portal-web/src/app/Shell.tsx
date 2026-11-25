import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { errorMessage } from '../lib/api';
import { daysUntil, initials } from '../lib/format';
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

type UnlockApi = { requireUnlocked: (then?: () => void) => void; openPrivacy: () => void };
const UnlockContext = createContext<UnlockApi | null>(null);
/** Runs `then` straight away when unlocked, otherwise after the user unlocks (or never, if they cancel). */
export const useShell = () => {
  const u = useContext(UnlockContext);
  if (!u) throw new Error('useShell outside Shell');
  return u;
};

const NAV: { to: string; label: string; icon: IconName; allowed: (r: Role) => boolean }[] = [
  { to: '/overview', label: 'Overview', icon: 'home', allowed: () => true },
  { to: '/leads', label: 'Leads', icon: 'inbox', allowed: can.readLeads },
  { to: '/replies', label: 'Replies & offers', icon: 'send', allowed: can.readLeads },
  { to: '/campaigns', label: 'Campaigns', icon: 'target', allowed: can.readLeads },
  { to: '/deletions', label: 'Deletion requests', icon: 'trash', allowed: can.handleDeletions },
  { to: '/settings', label: 'Settings', icon: 'gear', allowed: () => true },
];

const focusMainHeading = () => document.querySelector<HTMLElement>('#main h1')?.focus();

export function Shell() {
  const user = useUser();
  const { signOut } = useSession();
  const vault = useVault();
  const { toast } = useFeedback();
  const { theme, cycle } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const [unlockThen, setUnlockThen] = useState<{ then?: () => void } | null>(null);
  const [drawer, setDrawer] = useState<'nav' | 'privacy' | null>(null);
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

  // Route changes move focus to the new page's heading, or keep it where the change happened.
  const previous = useRef(location.pathname);
  useEffect(() => {
    const from = previous.current;
    const to = location.pathname;
    previous.current = to;
    if (from === to) return;
    setDrawer((d) => (d === 'nav' ? null : d));
    requestAnimationFrame(() => {
      let target: HTMLElement | null = null;
      if (/^\/leads\/[^/]+$/.test(to)) target = document.getElementById('lead-h');
      else if (to === '/leads' && /^\/leads\/[^/]+$/.test(from)) target = document.querySelector<HTMLElement>(`#leadList a[href="${from}"]`);
      else if (to.startsWith('/settings') && from.startsWith('/settings')) target = document.querySelector<HTMLElement>('.tabs a[aria-current="page"]');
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
      toast('Inbox locked. Leads stay hidden until someone unlocks it with the passphrase.', 'lock');
    } else requireUnlocked();
  };

  const doSignOut = async () => {
    setMenuOpen(false);
    vault.lock();
    await signOut();
    navigate('/sign-in', { replace: true });
    toast('Signed out. Your inbox is locked on this device.', 'lock');
  };

  const sidebar = (inDrawer: boolean) => (
    <>
      <Link className="brand" to="/overview">
        <span className="logo" aria-hidden="true">
          OX
        </span>
        <span>
          <span className="brand-name">OX Merchant Portal</span>
          <br />
          <span className="brand-sub">Business portal</span>
        </span>
      </Link>
      <MainNav role={user.role} />
      <div className="nav-foot">
        <button
          type="button"
          className="btn btn-outline btn-block"
          onClick={() => {
            if (inDrawer) setDrawer(null);
            requestAnimationFrame(() => setDrawer('privacy'));
          }}
        >
          <Icon name="shield" />
          How privacy works
        </button>
        <PartnerCard />
      </div>
    </>
  );

  return (
    <UnlockContext.Provider value={{ requireUnlocked, openPrivacy }}>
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
          {sidebar(false)}
        </aside>
        <div className="content">
          <header className="topbar">
            <button type="button" className="icon-btn plain menu-btn" aria-label="Open menu" onClick={() => setDrawer('nav')}>
              <Icon name="menu" />
            </button>
            <Link className="mob-brand brand" to="/overview">
              <span className="logo" aria-hidden="true">
                OX
              </span>
              <span className="sr-only">OX Merchant Portal, overview</span>
            </Link>
            <div className="topbar-spacer" />
            <button
              type="button"
              className={vault.unlocked ? 'lock-chip' : 'lock-chip locked'}
              aria-label={vault.unlocked ? 'Inbox unlocked on this device. Lock inbox' : 'Inbox locked. Unlock with your passphrase'}
              aria-describedby="lockHint"
              onClick={toggleLock}
              data-testid="lock-chip"
            >
              <Icon name={vault.unlocked ? 'unlock' : 'lock'} size="sm" />
              <span className="lock-label" aria-hidden="true">
                {vault.unlocked ? 'Inbox unlocked on this device' : 'Inbox locked'}
              </span>
            </button>
            <span id="lockHint" className="sr-only">
              Lead messages can be read only in a browser where the inbox is unlocked with your passphrase.
            </span>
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
                  if (location.pathname.startsWith('/settings')) focusMainHeading();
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

      {drawer === 'nav' ? (
        <Drawer side="left" label="Main menu" onClose={() => setDrawer(null)}>
          <div className="sidebar-inner">
            <div className="row-between">
              <span />
              <button type="button" className="icon-btn plain" aria-label="Close menu" onClick={() => setDrawer(null)}>
                <Icon name="x" />
              </button>
            </div>
            {sidebar(true)}
          </div>
        </Drawer>
      ) : null}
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
    </UnlockContext.Provider>
  );
}

function MainNav({ role }: { role: Role }) {
  const { overview } = useData();
  const location = useLocation();
  const newLeads = overview?.newLeads ?? 0;
  const open = overview?.openDeletions ?? 0;
  const urgent = overview?.nextDeletionDue != null && daysUntil(overview.nextDeletionDue) <= 7;
  return (
    <nav className="nav" aria-label="Main">
      {NAV.filter((n) => n.allowed(role)).map((n) => {
        let count: ReactNode = null;
        if (n.to === '/leads' && newLeads > 0)
          count = (
            <>
              <span className="count" aria-hidden="true">
                {newLeads}
              </span>
              <span className="sr-only">, {newLeads} new</span>
            </>
          );
        if (n.to === '/deletions' && open > 0)
          count = (
            <>
              <span className={urgent ? 'count alert' : 'count'} aria-hidden="true">
                {open}
              </span>
              <span className="sr-only">
                , {open} open{urgent ? ', one or more due within 7 days' : ''}
              </span>
            </>
          );
        return (
          <NavLink
            key={n.to}
            to={n.to}
            onClick={() => {
              // Activating the page you're on causes no navigation, so move focus to its heading.
              if (location.pathname === n.to) requestAnimationFrame(focusMainHeading);
            }}
          >
            <Icon name={n.icon} />
            <span>{n.label}</span>
            {count}
          </NavLink>
        );
      })}
    </nav>
  );
}

function PartnerCard() {
  const { partner } = useData();
  if (!partner) return null;
  return (
    <div className="partner-card">
      <div className="row">
        <span className="logo logo-sm" aria-hidden="true">
          {initials(partner.displayName)}
        </span>
        <div className="grow">
          <div className="partner-name">{partner.displayName}</div>
          <div className="xs muted mono">{partner.id}</div>
        </div>
      </div>
    </div>
  );
}

function UnlockDialog({ onCancel, onUnlocked }: { onCancel: () => void; onUnlocked: () => void }) {
  const vault = useVault();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const submit = async () => {
    if (!passphrase) {
      setError('Enter your inbox passphrase.');
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const ok = await vault.unlock(passphrase);
      if (cancelled.current) {
        if (ok) vault.lock(); // closed while working: stay locked
        return;
      }
      if (ok) onUnlocked();
      else {
        setError('That passphrase doesn’t match. Check for typing mistakes and try again.');
        setBusy(false);
        input.current?.select();
      }
    } catch (e) {
      if (cancelled.current) return;
      setError(`Your inbox couldn’t be unlocked right now. ${errorMessage(e)}`);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Unlock your inbox"
      subtitle="Enter the inbox passphrase your business uses to read leads."
      onClose={onCancel}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel="Unlocking…">
            <Icon name="key" />
            Unlock
          </BusyButton>
        </>
      }
    >
      <div className="field">
        <label htmlFor="unlock-pass">Inbox passphrase</label>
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
          The business Owner chose it during setup and shares it with the team in person.
        </span>
        <FieldError id="unlock-err" message={error} />
      </div>
      <details className="help-details">
        <summary>Forgotten the passphrase?</summary>
        <div className="small muted stack-sm mt-8">
          <p>Ask your business Owner first. For privacy, nobody can reset or recover it, not even OX.</p>
          <p>
            If no one on the team knows it, the Owner can create a new inbox key with a new passphrase in Settings, Inbox security. New leads will then work again, but leads you already received can’t be
            opened.
          </p>
        </div>
      </details>
      <Note icon="key">Leads are opened only in this browser; OX and the portal server can’t read them. The inbox locks itself after 15 minutes without activity and when you sign out.</Note>
    </Modal>
  );
}
