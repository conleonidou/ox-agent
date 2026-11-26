import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../lib/api';
import { ago, plural } from '../lib/format';
import { useData } from '../state/data';
import { useFeedback } from './feedback';
import { Icon, type IconName } from './icons';

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · OX Merchant Portal`;
  }, [title]);
}

export function PageHead({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <div className="page-head">
      <div className="grow">
        {back ? (
          <Link className="back-link" to={back.to}>
            <Icon name="chev-l" size="sm" />
            {back.label}
          </Link>
        ) : null}
        <h1 tabIndex={-1}>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ icon, title, text, action, level = 'h3' }: { icon: IconName; title: string; text: ReactNode; action?: ReactNode; level?: 'h2' | 'h3' }) {
  const H = level;
  return (
    <div className="empty">
      <span className="em-icon">
        <Icon name={icon} size="lg" />
      </span>
      <H className="h3">{title}</H>
      <p className="max-46">{text}</p>
      {action}
    </div>
  );
}

/** A button that stays focusable while working (a disabled button drops focus to <body>). */
export function BusyButton({
  busy,
  busyLabel,
  children,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { busy: boolean; busyLabel: string; ref?: Ref<HTMLButtonElement> }) {
  const { announce } = useFeedback();
  useEffect(() => {
    if (busy) announce(busyLabel);
  }, [busy, busyLabel, announce]);
  return (
    <button
      {...rest}
      aria-disabled={busy || rest['aria-disabled'] ? 'true' : undefined}
      data-busy={busy ? '' : undefined}
      onClick={(e) => {
        if (busy || rest['aria-disabled'] === true || rest['aria-disabled'] === 'true') {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {busy ? (
        <>
          <span className="spinner" aria-hidden="true" />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function FieldError({ id, message }: { id: string; message?: string | null }) {
  return (
    <p className="err" id={id} hidden={!message}>
      {message ? (
        <>
          <Icon name="alert" size="sm" />
          <span>{message}</span>
        </>
      ) : null}
    </p>
  );
}

export function Note({ icon, alert, children, role }: { icon: IconName; alert?: boolean; children: ReactNode; role?: 'alert' | 'note' | 'status' }) {
  return (
    <div className={alert ? 'note alert' : 'note'} role={role}>
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const { toast } = useFeedback();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast(`Copied ${label}.`, 'copy', 2500);
    } catch {
      toast('Couldn’t copy automatically. Select the text and copy it yourself.', 'alert');
    }
  };
  return (
    <button type="button" className="copy" aria-label={`Copy ${label}`} onClick={copy}>
      <span className="copy-text">{value}</span>
      <Icon name="copy" />
    </button>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="empty" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>Loading {what}…</p>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="card card-pad">
      <Note icon="alert" alert role="alert">
        <strong>{message}</strong>{' '}
        <button type="button" className="link-btn" onClick={onRetry}>
          Try again
        </button>
      </Note>
    </div>
  );
}

/** Re-renders every `ms`, for relative times ("checked 1 min ago"). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * "Up to date · checked 1 min ago" (redesign item 2). New customers arrive by themselves; "Check now"
 * is a small extra for people who want to be sure.
 */
export function SyncStatus() {
  const data = useData();
  const { toast } = useFeedback();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const check = data.relayCheck;
  const failing = check !== null && !check.ok;
  const notConnected = data.partner !== null && !data.partner.relayConnected;
  const when = check?.at ?? data.checkedAt;
  const text = notConnected
    ? 'Not connected to OX yet'
    : failing
      ? `OX can’t be reached right now · the portal keeps trying${check ? ` · last tried ${ago(check.at, now)}` : ''}`
      : when
        ? `Up to date · checked ${ago(when, now)}`
        : 'Checking for new customers…';
  const run = async () => {
    setBusy(true);
    try {
      const r = await data.checkNow();
      const parts = [r.leads ? plural(r.leads, 'new customer') : '', r.deletions ? plural(r.deletions, 'deletion request') : ''].filter(Boolean);
      toast(parts.length ? `${parts.join(' and ')}.` : 'Nothing new. You’re up to date.', 'refresh');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={failing || notConnected ? 'sync warn' : 'sync'} data-testid="sync-status">
      <span className="sync-dot" aria-hidden="true" />
      <span className="grow">{text}</span>
      <BusyButton type="button" className="btn btn-ghost btn-sm" aria-label={busy ? undefined : 'Check now'} busy={busy} busyLabel="Checking…" onClick={() => void run()}>
        <Icon name="refresh" size="sm" />
        <span className="sync-btn-label">Check now</span>
      </BusyButton>
    </div>
  );
}

/** Sub-page tabs (Offers): links, so each has an address and Back works. */
export function Tabs({ label, items, current }: { label: string; items: { to: string; label: string }[]; current: string }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((t) => (
        <Link key={t.to} to={t.to} aria-current={t.to === current ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
