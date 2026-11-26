import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { fingerprint } from '@ox-portal/crypto';
import { createPartnerKeys, MIN_PASSPHRASE, recoveryKit, wrapPartnerKeys, type NewKeys, type WrappedKeysResponse } from '@ox-portal/portal-core';
import { atobBytes, ID, normalizeMerchant } from '@ox-portal/shared';
import { AuthFrame } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { download } from '../lib/download';
import { fmtIsoDayWords } from '../lib/format';
import { OBLIGATIONS, OBLIGATION_TEXT, type Obligation } from '../lib/obligations';
import type { Partner } from '../lib/types';
import { useData } from '../state/data';
import { useSession, useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, FieldError, Note } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';
import { RestoreDialog } from './Settings';

/** Setup is done once the business has keys, has accepted the agreement and has been sent to OX. */
export const setupComplete = (p: Partner | null): p is Partner => !!p && p.hasKeys && p.agreementAcceptedAt !== null && p.catalogStatus !== 'DRAFT';

export const PURPOSES = ['Offers for regular customers', 'Loyalty rewards for regulars', 'New product announcements'];

export const keyFingerprint = async (base64: string | null) => (base64 ? fingerprint(atobBytes(base64) ?? new Uint8Array(0)) : '');

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 64);

/** Saves the backup file: the keys locked with the backup password, plus older keys still in use. */
export function saveBackupFile(partnerId: string, w: Pick<WrappedKeysResponse, 'wrappedKeys' | 'leadKey' | 'receiptKey' | 'keyVersion' | 'previous'>, createdAt: number) {
  const kit = recoveryKit(partnerId, w.wrappedKeys, { leadKey: w.leadKey, receiptKey: w.receiptKey, keyVersion: w.keyVersion, previous: w.previous }, createdAt);
  download(`ox-backup-${partnerId}-${new Date(createdAt).toISOString().slice(0, 10)}.json`, JSON.stringify(kit, null, 2));
}

const STEPS = ['Business', 'Your inbox', 'Backup', 'Agreement'];

/**
 * One guided flow (redesign item 7): business name → your inbox is created automatically → save your
 * backup → agreement → done. No keys, fingerprints or encryption words on the way.
 */
export function Setup() {
  const user = useUser();
  const data = useData();
  const [finished, setFinished] = useState(false);
  const [backupDone, setBackupDone] = useState(false);
  const [madeHere, setMadeHere] = useState(false);
  const p = data.partner;

  if (!data.partnerLoaded) return null;
  if (user.role !== 'OWNER') return <Navigate to="/" replace />;
  if (setupComplete(p) && !finished) return <Navigate to="/" replace />;

  const step = finished ? 5 : !p ? 1 : !p.hasKeys || (madeHere && !backupDone) ? 3 : 4;

  return (
    <AuthFrame title="Business setup" wide>
      <div className="row mb-8">
        <span className="logo" aria-hidden="true">
          OX
        </span>
        <strong>Set up your business</strong>
      </div>
      {step <= 4 ? (
        <ol className="stepper" aria-label="Setup progress">
          {STEPS.map((s, i) => {
            const n = i + 1;
            const done = n < step || (n === 2 && step >= 2 && !!p);
            const current = n === step;
            return (
              <li key={s} className={done ? 'done' : current ? 'current' : ''} aria-current={current ? 'step' : undefined}>
                {n}. {s}
                {done ? <span className="sr-only">, completed</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      {step === 1 ? <BusinessStep /> : null}
      {step === 3 && p ? <InboxAndBackupStep partner={p} onMade={() => setMadeHere(true)} onDone={() => setBackupDone(true)} /> : null}
      {step === 4 && p ? <AgreementStep onDone={() => setFinished(true)} /> : null}
      {step === 5 && p ? <DoneStep partner={p} /> : null}
    </AuthFrame>
  );
}

/** Moves focus to the step's heading when the step changes, as a route change would. */
function useStepFocus() {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

function BusinessStep() {
  const { setPartner } = useData();
  const { signOut } = useSession();
  const navigate = useNavigate();
  const h = useStepFocus();
  const [display, setDisplay] = useState('');
  const [id, setId] = useState('');
  const [idTouched, setIdTouched] = useState(false);
  const [aliases, setAliases] = useState('');
  const [aliasesTouched, setAliasesTouched] = useState(false);
  const [purpose, setPurpose] = useState(PURPOSES[0]!);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const names = aliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const er: Record<string, string> = {};
    if (!display.trim()) er.display = 'Enter the name customers know you by.';
    else if (display.trim().length > 60) er.display = 'Keep the name to 60 characters or fewer.';
    if (!id) er.id = 'Enter a business ID.';
    else if (!ID.test(id)) er.id = 'Use only letters, numbers, dots, dashes, colons or underscores, and start with a letter or number. For example: coffee-lab-nicosia.';
    if (!names.length) er.aliases = 'Add at least one name as it appears on card statements.';
    else if (names.length > 32) er.aliases = 'Add at most 32 names.';
    else if (names.some((n) => !normalizeMerchant(n))) er.aliases = 'Each name needs at least one letter or digit.';
    if (!purpose) er.purpose = 'Choose the purpose of your offers.';
    setErrors(er);
    const first = ['display', 'aliases', 'id', 'purpose'].find((k) => er[k]);
    if (first) {
      if (first === 'id') (document.getElementById('ob-more') as HTMLDetailsElement | null)?.setAttribute('open', '');
      return requestAnimationFrame(() => document.getElementById(`ob-${first}`)?.focus());
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ partner: Partner }>('POST', '/api/partner', { id, displayName: display.trim(), purpose, tradingNames: names });
      setPartner(r.partner);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const field = (key: string, label: string, input: ReactNode, hint?: string) => (
    <div className="field">
      <label htmlFor={`ob-${key}`}>{label}</label>
      {input}
      {hint ? (
        <span className="hint" id={`ob-${key}-h`}>
          {hint}
        </span>
      ) : null}
      <FieldError id={`err-${key}`} message={errors[key]} />
    </div>
  );
  const describe = (key: string, hint?: boolean) => (hint ? `ob-${key}-h err-${key}` : `err-${key}`);

  return (
    <div className="stack">
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        Tell us about your business
      </h1>
      <p className="muted small">OX checks these details before your business appears in the OX app. Customers see only your business name.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      <form className="stack" noValidate onSubmit={(e) => void submit(e)}>
        {field(
          'display',
          'Business name',
          <input
            id="ob-display"
            className="input"
            autoComplete="organization"
            maxLength={80}
            value={display}
            onChange={(e) => {
              setDisplay(e.target.value);
              if (!idTouched) setId(slug(e.target.value));
              if (!aliasesTouched) setAliases(e.target.value.trim());
            }}
            aria-invalid={errors.display ? 'true' : 'false'}
            aria-describedby={describe('display', true)}
          />,
          'As customers know you. Shown on your Subscribe button in the OX app and with your offers.',
        )}
        {field(
          'aliases',
          'Name on card statements',
          <input
            id="ob-aliases"
            className="input"
            value={aliases}
            onChange={(e) => {
              setAliases(e.target.value);
              setAliasesTouched(true);
            }}
            aria-invalid={errors.aliases ? 'true' : 'false'}
            aria-describedby={describe('aliases', true)}
          />,
          'Exactly as it appears on card or Apple Pay statements; separate several with commas. Customers’ phones use it to recognise visits privately; you never see them.',
        )}
        {field(
          'purpose',
          'What you’ll send',
          <select id="ob-purpose" className="select" value={purpose} onChange={(e) => setPurpose(e.target.value)} aria-invalid={errors.purpose ? 'true' : 'false'} aria-describedby={describe('purpose')}>
            {PURPOSES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>,
        )}
        <details className="help-details" id="ob-more">
          <summary>Business ID (made from your name)</summary>
          <div className="mt-8">
            {field(
              'id',
              'Business ID',
              <input
                id="ob-id"
                className="input mono"
                spellCheck={false}
                autoComplete="off"
                maxLength={128}
                value={id}
                onChange={(e) => {
                  setId(e.target.value.trim());
                  setIdTouched(true);
                }}
                aria-invalid={errors.id ? 'true' : 'false'}
                aria-describedby={describe('id', true)}
              />,
              'A short code OX uses to recognise you. It can’t be changed later.',
            )}
          </div>
        </details>
        <div className="row-between">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void signOut().then(() => navigate('/sign-in', { replace: true }));
            }}
          >
            Cancel and sign out
          </button>
          <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy} busyLabel="Saving…">
            Continue
            <Icon name="chev-r" size="sm" />
          </BusyButton>
        </div>
      </form>
    </div>
  );
}

function InboxAndBackupStep({ partner, onMade, onDone }: { partner: Partner; onMade: () => void; onDone: () => void }) {
  const { setPartner } = useData();
  const vault = useVault();
  const { usedPasskey } = useSession();
  const { toast } = useFeedback();
  const h = useStepFocus();
  // The inbox key is made automatically, in this browser, as soon as this step opens.
  const keys = useRef<NewKeys | null>(null);
  if (!keys.current && !partner.hasKeys) keys.current = createPartnerKeys();
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ pass?: string; confirm?: string; kit?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<WrappedKeysResponse | null>(null);
  const [kitConfirmed, setKitConfirmed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const createdAt = useRef(Date.now());

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const k = keys.current;
    if (!k) return;
    const er: typeof errors = {};
    if (pass.length < MIN_PASSPHRASE) er.pass = `Use at least ${MIN_PASSPHRASE} characters.`;
    else if (confirm !== pass) er.confirm = 'The passwords don’t match.';
    setErrors(er);
    if (er.pass) return document.getElementById('ob-pass')?.focus();
    if (er.confirm) return document.getElementById('ob-confirm')?.focus();
    setBusy(true);
    setError(null);
    try {
      const wrapped = await wrapPartnerKeys(k, pass);
      const r = await api<{ partner: Partner; keyVersion: number }>('PUT', '/api/partner/keys', { leadKey: k.leadKey, receiptKey: k.receiptKey, wrappedKeys: wrapped });
      onMade();
      vault.adopt({ partnerId: partner.id, leadPrivateKey: k.leadPrivateKey, receiptPrivateKey: k.receiptPrivateKey, version: r.keyVersion ?? 1, previous: [] });
      const w: WrappedKeysResponse = { wrappedKeys: wrapped, leadKey: k.leadKey, receiptKey: k.receiptKey, keyVersion: r.keyVersion ?? 1, previous: [] };
      createdAt.current = r.partner.keyCreatedAt ?? Date.now();
      saveBackupFile(partner.id, w, createdAt.current);
      setSaved(w);
      setPass('');
      setConfirm('');
      setPartner(r.partner);
      toast('Backup file saved to your downloads. Move it somewhere safe, away from this device.', 'download');
      requestAnimationFrame(() => document.getElementById('ob-kit')?.focus());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (!kitConfirmed) {
      setErrors({ kit: 'Confirm that you’ve stored the backup file somewhere safe.' });
      return document.getElementById('ob-kit')?.focus();
    }
    onDone();
  };

  return (
    <div className="stack">
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        Save your backup
      </h1>
      <ul className="plain-list stack-sm">
        <li className="check done">
          <Icon name="check" size="sm" />
          <span>
            <strong className="strong-text">Your private inbox is ready.</strong> Customers’ phones lock every message so that only your business can open it, not OX and not this portal’s server.
          </span>
        </li>
      </ul>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      {saved ? (
        <form className="stack" noValidate onSubmit={next}>
          <Note icon="check">
            <strong>Backup file saved to your downloads.</strong> Move it somewhere safe, away from this device, for example a USB stick in the office safe.
          </Note>
          <button type="button" className="btn btn-secondary" onClick={() => saveBackupFile(partner.id, saved, createdAt.current)}>
            <Icon name="download" />
            Save it again
          </button>
          <label className="check">
            <input type="checkbox" id="ob-kit" checked={kitConfirmed} onChange={(e) => setKitConfirmed(e.target.checked)} aria-invalid={errors.kit && !kitConfirmed ? 'true' : 'false'} aria-describedby="err-kit" /> I’ve stored
            the backup file somewhere safe and will remember the backup password.
          </label>
          <FieldError id="err-kit" message={errors.kit} />
          <div className="row-between">
            <span />
            <button type="submit" className="btn btn-primary btn-lg">
              Continue
              <Icon name="chev-r" size="sm" />
            </button>
          </div>
        </form>
      ) : (
        <form className="stack" noValidate onSubmit={(e) => void save(e)}>
          <p className="small muted">
            {usedPasskey
              ? 'Every day you’ll unlock with your passkey, like signing in. The backup is for emergencies only: if this portal’s copy is ever lost, the backup file and its password bring everything back.'
              : 'You’ll unlock with this backup password. It also opens the backup file: if this portal’s copy is ever lost, the file and its password bring everything back.'}{' '}
            Nobody can recover the password for you, not even OX.
          </p>
          <div className="field">
            <label htmlFor="ob-pass">Backup password</label>
            <input id="ob-pass" className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} aria-invalid={errors.pass ? 'true' : 'false'} aria-describedby="ob-pass-h err-pass" />
            <span className="hint" id="ob-pass-h">
              At least {MIN_PASSPHRASE} characters. A few unrelated words work well, such as “harbour lemon bicycle tram”.
            </span>
            <FieldError id="err-pass" message={errors.pass} />
          </div>
          <div className="field">
            <label htmlFor="ob-confirm">Repeat the backup password</label>
            <input id="ob-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={errors.confirm ? 'true' : 'false'} aria-describedby="err-confirm" />
            <FieldError id="err-confirm" message={errors.confirm} />
          </div>
          <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy} busyLabel="Saving…">
            <Icon name="download" />
            Save backup file
          </BusyButton>
          <p className="small muted">
            Setting up again after losing everything?{' '}
            <button type="button" className="link-btn" onClick={() => setRestoring(true)}>
              Restore from a backup file instead
            </button>
          </p>
        </form>
      )}
      {restoring ? (
        <RestoreDialog
          onClose={() => {
            setRestoring(false);
          }}
        />
      ) : null}
    </div>
  );
}

function AgreementStep({ onDone }: { onDone: () => void }) {
  const { setPartner } = useData();
  const user = useUser();
  const h = useStepFocus();
  const [accepted, setAccepted] = useState<Set<Obligation>>(new Set());
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const all = OBLIGATIONS.every((o) => accepted.has(o));
    setInvalid(!all);
    if (!all) {
      const first = OBLIGATIONS.find((o) => !accepted.has(o));
      return document.getElementById(`ob-agree-${first}`)?.focus();
    }
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/api/partner/agreement', { obligations: [...OBLIGATIONS] });
      const r = await api<{ partner: Partner }>('POST', '/api/partner/submit');
      setPartner(r.partner);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        Accept the partner agreement
      </h1>
      <p className="muted small">
        Under EU data-protection law (GDPR), your business is responsible for the messages customers send you (you are the “data controller”). OX delivers them for you from servers in the EU (as your “processor”).
      </p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      <form className="stack" noValidate onSubmit={(e) => void submit(e)}>
        <fieldset className="stack-sm" aria-describedby="err-agree">
          <legend className="legend legend-gap">I agree to</legend>
          {OBLIGATIONS.map((o) => (
            <label className="check" key={o}>
              <input
                type="checkbox"
                id={`ob-agree-${o}`}
                checked={accepted.has(o)}
                aria-invalid={invalid && !accepted.has(o) ? 'true' : 'false'}
                onChange={(e) =>
                  setAccepted((s) => {
                    const next = new Set(s);
                    if (e.target.checked) next.add(o);
                    else next.delete(o);
                    return next;
                  })
                }
              />{' '}
              {OBLIGATION_TEXT[o]}
            </label>
          ))}
        </fieldset>
        <FieldError id="err-agree" message={invalid ? 'Tick every point to accept the agreement.' : null} />
        <p className="xs muted">
          Accepted by {user.displayName} ({user.email}) as Owner. Draft wording, to be confirmed by legal counsel under Cyprus and EU law before launch.
        </p>
        <div className="row-between">
          <span />
          <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy} busyLabel="Sending…">
            <Icon name="edit" size="sm" />
            Accept and send to OX
          </BusyButton>
        </div>
      </form>
    </div>
  );
}

function DoneStep({ partner }: { partner: Partner }) {
  const navigate = useNavigate();
  const data = useData();
  const vault = useVault();
  const h = useStepFocus();
  const next = data.nextOxUpdate;
  const passkey = vault.access?.accessKey;
  return (
    <div className="stack align-start">
      <span className="logo logo-lg" aria-hidden="true">
        <Icon name="check" size="lg" />
      </span>
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        You’re all set
      </h1>
      <p className="muted">
        OX checks your details. Once approved, {partner.displayName} appears in the OX app with the next OX update{next ? `, expected ${fmtIsoDayWords(next.date)}` : ''}, and customers can start asking to hear from you.
      </p>
      <ol className="timeline w-full">
        <li>
          <span className="tl-dot">
            <Icon name="check" />
          </span>
          <div>
            <div className="tl-title">Business details</div>
            <div className="tl-sub">{partner.displayName}</div>
          </div>
        </li>
        <li>
          <span className="tl-dot">
            <Icon name="check" />
          </span>
          <div>
            <div className="tl-title">Private inbox and backup</div>
            <div className="tl-sub">{passkey ? 'Your passkey unlocks it; the backup file is for emergencies' : 'Unlock with the backup password'}</div>
          </div>
        </li>
        <li>
          <span className="tl-dot">
            <Icon name="check" />
          </span>
          <div>
            <div className="tl-title">Agreement accepted</div>
            <div className="tl-sub">All five points</div>
          </div>
        </li>
        <li>
          <span className="tl-dot todo">
            <Icon name="clock" />
          </span>
          <div>
            <div className="tl-title">Listed in the OX app</div>
            <div className="tl-sub">After OX approval, with the next OX update{next ? ` (${fmtIsoDayWords(next.date)})` : ''}</div>
          </div>
        </li>
      </ol>
      <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/')}>
        Go to Home
        <Icon name="chev-r" size="sm" />
      </button>
    </div>
  );
}
