import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { Icon } from './icons';

/**
 * A modal on the native <dialog> (focus is contained by the browser). Rendering it opens it and
 * unmounting closes it; focus then returns to the control that opened it, or to the page heading if
 * that control is gone. When one dialog hands over to another (unlock, then the action it unlocked),
 * the second keeps the original opener.
 */

type ModalProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  wide?: boolean;
  /** On phones, slides up from the bottom so the actions sit under the thumb. */
  sheet?: boolean;
  onClose: () => void;
  /** Called on submit (Enter or the submit button); ignored while busy. */
  onSubmit?: () => void;
  busy?: boolean;
  footer: ReactNode;
  children: ReactNode;
};

export function focusHeading() {
  (document.querySelector<HTMLElement>('#main h1') ?? document.querySelector<HTMLElement>('#main'))?.focus();
}

export function Modal({ title, subtitle, wide, sheet, onClose, onSubmit, busy, footer, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const subId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const d = ref.current!;
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    d.showModal();
    const first =
      d.querySelector<HTMLElement>('[autofocus]') ??
      d.querySelector<HTMLElement>('.modal-body input:not([type="hidden"]), .modal-body select, .modal-body textarea, .modal-body button') ??
      d.querySelector<HTMLElement>('.modal-foot .btn');
    first?.focus();
    return () => {
      if (d.open) d.close();
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        if (opener?.isConnected && !opener.hasAttribute('disabled')) opener.focus();
        else focusHeading();
      });
    };
  }, []);

  useEffect(() => {
    const d = ref.current!;
    const cancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    d.addEventListener('cancel', cancel);
    return () => d.removeEventListener('cancel', cancel);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit?.();
  };

  return (
    <dialog
      ref={ref}
      className={`modal${wide ? ' wide' : ''}${sheet ? ' sheet' : ''}`}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subId : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) close.current();
      }}
    >
      <form className="modal-form" noValidate onSubmit={submit}>
        <div className="modal-head">
          <div className="stack-sm">
            <h2 id={titleId}>{title}</h2>
            {subtitle ? (
              <p className="muted small" id={subId}>
                {subtitle}
              </p>
            ) : null}
          </div>
          <button type="button" className="icon-btn plain" aria-label="Close" onClick={() => close.current()}>
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        <div className="modal-foot">{footer}</div>
      </form>
    </dialog>
  );
}

/** A side drawer (privacy explainer, mobile navigation) on the same native dialog. */
export function Drawer({ side, label, labelledBy, onClose, children }: { side: 'left' | 'right'; label?: string; labelledBy?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const d = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    d.showModal();
    (d.querySelector<HTMLElement>('[aria-current="page"]') ?? d.querySelector<HTMLElement>('[data-autofocus]') ?? d.querySelector<HTMLElement>('a, button'))?.focus();
    const cancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    d.addEventListener('cancel', cancel);
    return () => {
      d.removeEventListener('cancel', cancel);
      if (d.open) d.close();
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        if (opener?.isConnected && document.activeElement === document.body) opener.focus();
      });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`drawer drawer-${side}`}
      aria-label={label}
      aria-labelledby={labelledBy}
      onClick={(e) => {
        if (e.target === e.currentTarget) close.current();
      }}
    >
      {children}
    </dialog>
  );
}
