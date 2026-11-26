import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';

/**
 * Toasts and a screen-reader announcer. Both live regions stay in the page for its whole life, so
 * screen readers reliably speak what is put into them (a re-created live region often is not).
 */

type Toast = { id: number; message: string; icon: IconName; ms: number };
type Feedback = { toast: (message: string, icon?: IconName, ms?: number) => void; announce: (message: string) => void };

const FeedbackContext = createContext<Feedback | null>(null);
export const useFeedback = () => {
  const f = useContext(FeedbackContext);
  if (!f) throw new Error('useFeedback outside FeedbackProvider');
  return f;
};

let nextId = 1;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [spoken, setSpoken] = useState('');
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((message: string, icon: IconName = 'check', ms = 6000) => {
    setToasts((t) => [...t.slice(-3), { id: nextId++, message, icon, ms }]);
  }, []);
  const announce = useCallback((message: string) => {
    setSpoken('');
    clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => setSpoken(message), 60);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const value = useMemo(() => ({ toast, announce }), [toast, announce]);

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">
        {spoken}
      </div>
    </FeedbackContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Paused while the pointer or keyboard focus is on it, so it can be read (WCAG 2.2.1).
  const arm = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onDismiss(toast.id), toast.ms);
  }, [onDismiss, toast]);
  const pause = () => clearTimeout(timer.current);
  useEffect(() => {
    arm();
    return () => clearTimeout(timer.current);
  }, [arm]);
  const close = () => {
    const hadFocus = el.current?.contains(document.activeElement);
    onDismiss(toast.id);
    if (hadFocus) (document.querySelector<HTMLElement>('#main h1') ?? document.querySelector<HTMLElement>('#main'))?.focus();
  };
  return (
    <div className="toast" ref={el} onMouseEnter={pause} onMouseLeave={arm} onFocus={pause} onBlur={arm}>
      <Icon name={toast.icon} />
      <div className="grow">{toast.message}</div>
      <button type="button" aria-label="Dismiss notification" onClick={close}>
        <Icon name="x" size="sm" />
      </button>
    </div>
  );
}
