import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router';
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
}: ButtonHTMLAttributes<HTMLButtonElement> & { busy: boolean; busyLabel: string }) {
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
