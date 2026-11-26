import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { AuthFrame } from '../app/Shell';
import { errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { BusyButton, FieldError, Note } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export function AuthBrand({ sub = 'For OX partner businesses' }: { sub?: string }) {
  return (
    <div className="row">
      <span className="logo" aria-hidden="true">
        OX
      </span>
      <div>
        <div className="auth-brand">OX Merchant Portal</div>
        <div className="small muted">{sub}</div>
      </div>
    </div>
  );
}

/** FR-1: passkey sign-in; the first person creates the Owner account; development sign-in only when enabled. */
export function SignIn() {
  const s = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState<null | 'passkey' | 'register' | 'dev'>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [devEmail, setDevEmail] = useState('');
  const [devName, setDevName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string; devEmail?: string }>({});
  const errorRef = useRef<HTMLDivElement>(null);
  const from = (location.state as { from?: string } | null)?.from;

  if (s.status === 'in') return <Navigate to={from && from !== '/sign-in' ? from : '/'} replace />;

  const needsSetup = s.authState?.needsSetup ?? false;
  const devLogin = s.authState?.devLogin ?? false;
  const webauthn = browserSupportsWebAuthn();

  const run = async (kind: 'passkey' | 'register' | 'dev', action: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      await action();
      toast('Signed in.', 'unlock');
      navigate(from && from !== '/sign-in' ? from : '/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  };

  const submitRegister = (e: FormEvent) => {
    e.preventDefault();
    const errs = { name: name.trim() ? undefined : 'Enter your name.', email: EMAIL.test(email.trim()) ? undefined : 'Enter a valid work email.' };
    setFieldErrors(errs);
    if (errs.name) return document.getElementById('su-name')?.focus();
    if (errs.email) return document.getElementById('su-email')?.focus();
    void run('register', () => s.register({ displayName: name.trim(), email: email.trim() }));
  };

  const submitDev = (e: FormEvent) => {
    e.preventDefault();
    const err = EMAIL.test(devEmail.trim()) ? undefined : devEmail ? 'Enter a valid email address.' : 'Enter your work email.';
    setFieldErrors({ devEmail: err });
    if (err) return document.getElementById('dev-email')?.focus();
    void run('dev', () => s.devSignIn(devEmail.trim(), needsSetup && devName.trim() ? devName.trim() : undefined));
  };

  return (
    <AuthFrame title={needsSetup ? 'Create the Owner account' : 'Sign in'}>
      <AuthBrand />
      <div className="stack-sm">
        <h1 tabIndex={-1} className="auth-title">
          {needsSetup ? 'Create the Owner account' : 'Sign in'}
        </h1>
        <p className="muted small">
          {needsSetup
            ? 'This portal has no accounts yet. The first person becomes the Owner and sets up the business. You sign in with a passkey (your face, fingerprint or screen lock), so there’s no password to remember.'
            : 'Use your passkey: your face, fingerprint or screen lock. Signing in also unlocks your inbox.'}
        </p>
      </div>

      {s.ended ? (
        <Note icon="clock" role="status">
          Your session ended. Sign in again.
        </Note>
      ) : null}
      {error ? (
        <div tabIndex={-1} ref={errorRef} className="note alert" role="alert">
          <Icon name="alert" />
          <div>{error}</div>
        </div>
      ) : null}
      {!webauthn ? (
        <Note icon="info">This browser can’t use passkeys. Open the portal in a current version of Chrome, Edge, Firefox or Safari.</Note>
      ) : null}

      {needsSetup ? (
        <form className="stack" noValidate onSubmit={submitRegister}>
          <div className="field">
            <label htmlFor="su-name">Your name</label>
            <input id="su-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={fieldErrors.name ? 'true' : 'false'} aria-describedby="err-su-name" />
            <FieldError id="err-su-name" message={fieldErrors.name} />
          </div>
          <div className="field">
            <label htmlFor="su-email">Work email</label>
            <input
              id="su-email"
              className="input"
              type="email"
              autoComplete="username webauthn"
              placeholder="you@business.example"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={fieldErrors.email ? 'true' : 'false'}
              aria-describedby="err-su-email"
            />
            <FieldError id="err-su-email" message={fieldErrors.email} />
          </div>
          <BusyButton type="submit" className="btn btn-primary btn-lg btn-block" busy={busy === 'register'} busyLabel="Waiting for your passkey…" aria-disabled={!webauthn}>
            <Icon name="key" />
            Create passkey and continue
          </BusyButton>
        </form>
      ) : (
        <BusyButton type="button" className="btn btn-primary btn-lg btn-block" busy={busy === 'passkey'} busyLabel="Waiting for your passkey…" aria-disabled={!webauthn} onClick={() => void run('passkey', s.signInWithPasskey)}>
          <Icon name="key" />
          Sign in with passkey
        </BusyButton>
      )}

      {devLogin ? (
        <section className="dev-box" aria-labelledby="dev-h">
          <div className="row-between">
            <h2 id="dev-h" className="h-16">
              Development sign-in
            </h2>
            <span className="pill pill-dashed">
              <Icon name="flask" />
              Local only
            </span>
          </div>
          <p className="small muted">This server was started with development sign-in on. It signs in by email without a passkey{needsSetup ? ' and creates the Owner' : ''}, so the inbox then opens with the backup password. It is off by default and must stay off anywhere real.</p>
          <form className="stack-sm" noValidate onSubmit={submitDev}>
            {needsSetup ? (
              <div className="field">
                <label htmlFor="dev-name">Your name (optional)</label>
                <input id="dev-name" className="input" autoComplete="name" value={devName} onChange={(e) => setDevName(e.target.value)} />
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="dev-email">Work email</label>
              <input
                id="dev-email"
                className="input"
                type="email"
                autoComplete="username"
                value={devEmail}
                onChange={(e) => setDevEmail(e.target.value)}
                aria-invalid={fieldErrors.devEmail ? 'true' : 'false'}
                aria-describedby="err-dev-email"
              />
              <FieldError id="err-dev-email" message={fieldErrors.devEmail} />
            </div>
            <BusyButton type="submit" className="btn btn-secondary btn-block" busy={busy === 'dev'} busyLabel="Signing in…">
              Sign in without a passkey
            </BusyButton>
          </form>
        </section>
      ) : null}

      <Note icon="shield">OX never shows you who your customers are, and only your team can read the messages they send you.</Note>
      {!needsSetup ? <p className="auth-foot">Invited to a team? Open the invitation link the Owner shared with you.</p> : null}
    </AuthFrame>
  );
}
