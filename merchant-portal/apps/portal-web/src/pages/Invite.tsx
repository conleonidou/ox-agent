import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { AuthFrame } from '../app/Shell';
import { errorMessage } from '../lib/api';
import { useSession } from '../state/session';
import { BusyButton, FieldError, Note } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';
import { AuthBrand } from './SignIn';

/** Joining a team from an invitation link: the invite fixes the email and role; the person creates a passkey. */
export function Invite() {
  const { token = '' } = useParams();
  const s = useSession();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  if (s.status === 'in') return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setNameError('Enter your name.');
      document.getElementById('iv-name')?.focus();
      return;
    }
    setNameError(null);
    setBusy(true);
    setError(null);
    try {
      await s.register({ displayName: name.trim(), invite: token });
      toast('Welcome to the team. You’re signed in.', 'check');
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  };

  return (
    <AuthFrame title="Join your team">
      <AuthBrand />
      <div className="stack-sm">
        <h1 tabIndex={-1} className="auth-title">
          Join your team
        </h1>
        <p className="muted small">You were invited to your business’s OX portal. Create a passkey (your face, fingerprint or screen lock) to accept. Your role and email come from the invitation.</p>
      </div>
      {error ? (
        <div tabIndex={-1} ref={errorRef} className="note alert" role="alert">
          <Icon name="alert" />
          <div>{error}</div>
        </div>
      ) : null}
      <form className="stack" noValidate onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="iv-name">Your name</label>
          <input id="iv-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={nameError ? 'true' : 'false'} aria-describedby="err-iv-name" />
          <FieldError id="err-iv-name" message={nameError} />
        </div>
        <BusyButton type="submit" className="btn btn-primary btn-lg btn-block" busy={busy} busyLabel="Waiting for your passkey…" aria-disabled={!browserSupportsWebAuthn()}>
          <Icon name="key" />
          Create passkey and join
        </BusyButton>
      </form>
      <Note icon="shield">After you join, the Owner gives you access with one tap. From then on your passkey signs you in and unlocks customers’ messages; there’s no password to share. Invitations work once and expire after 7 days.</Note>
      <p className="auth-foot">
        Already on the team? <Link to="/sign-in">Sign in</Link>
      </p>
    </AuthFrame>
  );
}
