import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { fingerprint } from '@ox-portal/crypto';
import { createPartnerKeys, MIN_PASSPHRASE, recoveryKit, wrapPartnerKeys, type WrappedKeys } from '@ox-portal/portal-core';
import { atobBytes, ID, normalizeMerchant } from '@ox-portal/shared';
import { AuthFrame } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { download } from '../lib/download';
import { OBLIGATIONS, OBLIGATION_TEXT, type Obligation } from '../lib/obligations';
import type { Partner } from '../lib/types';
import { useData } from '../state/data';
import { useSession, useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, FieldError, Note } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

/** Setup is done once the partner has keys, has accepted the agreement and has submitted its catalog entry. */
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

/** Saves the recovery kit (FR-3): wrapped keys and public halves, useless without the passphrase. */
export function saveRecoveryKit(partnerId: string, wrapped: WrappedKeys, published: { leadKey: string; receiptKey: string }, createdAt: number) {
  download(`ox-recovery-file-${partnerId}-${new Date(createdAt).toISOString().slice(0, 10)}.json`, JSON.stringify(recoveryKit(partnerId, wrapped, published, createdAt), null, 2));
}

const STEPS = ['Business', 'Inbox security', 'Agreement'];

/** FR-2..FR-4: business details → key made on this device → agreement → catalog entry request. */
export function Setup() {
  const user = useUser();
  const data = useData();
  const [finished, setFinished] = useState(false);
  const [keyStepDone, setKeyStepDone] = useState(false);
  const [madeKeyHere, setMadeKeyHere] = useState(false);
  const p = data.partner;

  if (!data.partnerLoaded) return null;
  if (user.role !== 'OWNER') return <Navigate to="/" replace />;
  if (setupComplete(p) && !finished) return <Navigate to="/overview" replace />;

  const step = finished ? 4 : !p ? 1 : !p.hasKeys || (madeKeyHere && !keyStepDone) ? 2 : 3;

  return (
    <AuthFrame title="Business setup" wide>
      <div className="row mb-8">
        <span className="logo" aria-hidden="true">
          OX
        </span>
        <strong>Set up your business</strong>
      </div>
      {step <= 3 ? (
        <ol className="stepper" aria-label="Setup progress">
          {STEPS.map((s, i) => (
            <li key={s} className={i + 1 < step ? 'done' : i + 1 === step ? 'current' : ''} aria-current={i + 1 === step ? 'step' : undefined}>
              {i + 1}. {s}
              {i + 1 < step ? <span className="sr-only">, completed</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {step === 1 ? <BusinessStep /> : null}
      {step === 2 && p ? <KeyStep partner={p} onKeyMade={() => setMadeKeyHere(true)} onDone={() => setKeyStepDone(true)} /> : null}
      {step === 3 && p ? <AgreementStep onDone={() => setFinished(true)} /> : null}
      {step === 4 && p ? <DoneStep partner={p} /> : null}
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
  const [purpose, setPurpose] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const names = aliases.split(',').map((s) => s.trim()).filter(Boolean);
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
    const first = ['display', 'id', 'aliases', 'purpose'].find((k) => er[k]);
    if (first) return document.getElementById(`ob-${first}`)?.focus();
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
          'Name customers see in OX',
          <input
            id="ob-display"
            className="input"
            autoComplete="organization"
            maxLength={80}
            value={display}
            onChange={(e) => {
              setDisplay(e.target.value);
              if (!idTouched) setId(slug(e.target.value));
            }}
            aria-invalid={errors.display ? 'true' : 'false'}
            aria-describedby={describe('display', true)}
          />,
          'Shown on the Subscribe button and with your offers.',
        )}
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
          'A short code for your business, made from your name. OX uses it to recognise you. It can’t be changed later.',
        )}
        {field(
          'aliases',
          'Names on card statements',
          <input id="ob-aliases" className="input" value={aliases} onChange={(e) => setAliases(e.target.value)} aria-invalid={errors.aliases ? 'true' : 'false'} aria-describedby={describe('aliases', true)} />,
          'Separate with commas, exactly as they appear on card or Apple Pay statements. Customers’ phones use them to recognise purchases at your business; you never see those purchases.',
        )}
        {field(
          'purpose',
          'Purpose of your offers',
          <select id="ob-purpose" className="select" value={purpose} onChange={(e) => setPurpose(e.target.value)} aria-invalid={errors.purpose ? 'true' : 'false'} aria-describedby={describe('purpose')}>
            <option value="">Choose a purpose</option>
            {PURPOSES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>,
        )}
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
          <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel="Saving…">
            Continue
            <Icon name="chev-r" size="sm" />
          </BusyButton>
        </div>
      </form>
    </div>
  );
}

function KeyStep({ partner, onKeyMade, onDone }: { partner: Partner; onKeyMade: () => void; onDone: () => void }) {
  const { setPartner } = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const h = useStepFocus();
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ pass?: string; confirm?: string; kit?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ wrapped: WrappedKeys; leadKey: string; receiptKey: string; createdAt: number; fp: string } | null>(null);
  const [kitSaved, setKitSaved] = useState(false);
  const [kitConfirmed, setKitConfirmed] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const er: typeof errors = {};
    if (pass.length < MIN_PASSPHRASE) er.pass = `Use at least ${MIN_PASSPHRASE} characters.`;
    else if (confirm !== pass) er.confirm = 'The passphrases don’t match.';
    setErrors(er);
    if (er.pass) return document.getElementById('ob-pass')?.focus();
    if (er.confirm) return document.getElementById('ob-confirm')?.focus();
    setBusy(true);
    setError(null);
    try {
      const k = createPartnerKeys();
      const wrapped = await wrapPartnerKeys(k, pass);
      const r = await api<{ partner: Partner }>('PUT', '/api/partner/keys', { leadKey: k.leadKey, receiptKey: k.receiptKey, wrappedKeys: wrapped });
      vault.adopt({ partnerId: partner.id, leadPrivateKey: k.leadPrivateKey, receiptPrivateKey: k.receiptPrivateKey });
      setMade({ wrapped, leadKey: k.leadKey, receiptKey: k.receiptKey, createdAt: r.partner.keyCreatedAt ?? Date.now(), fp: await keyFingerprint(k.leadKey) });
      setPass('');
      setConfirm('');
      onKeyMade();
      setPartner(r.partner);
      toast('Inbox key created. Next, save your recovery file.', 'key');
      requestAnimationFrame(() => document.getElementById('ob-save-kit')?.focus());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const next = (e: FormEvent) => {
    e.preventDefault();
    const kit = kitConfirmed && kitSaved ? undefined : kitSaved ? 'Confirm that you’ve stored the recovery file.' : 'Save the recovery file, then confirm that you’ve stored it.';
    setErrors({ kit });
    if (kit) return document.getElementById(kitSaved ? 'ob-kit' : 'ob-save-kit')?.focus();
    onDone();
  };

  return (
    <div className="stack">
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        Protect your inbox
      </h1>
      <p className="muted small">Customers’ phones lock every lead so that only your business can open it. Here you create the inbox key that opens them, protected by a passphrase only your team knows.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      {made ? (
        <form className="stack" noValidate onSubmit={next}>
          <div className="field">
            <span className="label">Security code</span>
            <div className="fingerprint" data-testid="setup-fingerprint">
              {made.fp}
            </div>
            <span className="hint">A short code that identifies your inbox key. Settings shows the same code, so you can check they match.</span>
          </div>
          <Note icon="alert">
            <strong>Save your recovery file.</strong> It’s a backup copy of your inbox key, locked with your passphrase. If the portal’s copy were ever lost, this file and your passphrase are the only way to open leads already sent to you. Nobody else can, not even OX.
          </Note>
          <button
            type="button"
            className="btn btn-secondary"
            id="ob-save-kit"
            onClick={() => {
              saveRecoveryKit(partner.id, made.wrapped, made, made.createdAt);
              setKitSaved(true);
              toast('Recovery file saved to your downloads. Move it somewhere safe, away from this computer.', 'download');
            }}
          >
            <Icon name="download" />
            {kitSaved ? 'Recovery file saved. Save again' : 'Save recovery file'}
          </button>
          <label className="check">
            <input type="checkbox" id="ob-kit" checked={kitConfirmed} onChange={(e) => setKitConfirmed(e.target.checked)} aria-invalid={errors.kit && !kitConfirmed ? 'true' : 'false'} aria-describedby="err-kit" /> I’ve stored the
            recovery file somewhere safe, away from this computer, for example on a USB stick kept in the office safe.
          </label>
          <FieldError id="err-kit" message={errors.kit} />
          <div className="row-between">
            <span />
            <button type="submit" className="btn btn-primary">
              Continue
              <Icon name="chev-r" size="sm" />
            </button>
          </div>
        </form>
      ) : (
        <form className="stack" noValidate onSubmit={(e) => void create(e)}>
          <div className="card card-pad stack-sm ob-key-card">
            <div className="row">
              <Icon name="key" size="lg" />
              <strong>Choose an inbox passphrase</strong>
            </div>
            <p className="small muted">Everyone on your team who reads leads or handles deletion requests uses this passphrase to unlock the inbox. Share it with them in person, never by email or chat. OX never sees it.</p>
          </div>
          <div className="field">
            <label htmlFor="ob-pass">Passphrase</label>
            <input id="ob-pass" className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} aria-invalid={errors.pass ? 'true' : 'false'} aria-describedby="ob-pass-h err-pass" />
            <span className="hint" id="ob-pass-h">
              At least {MIN_PASSPHRASE} characters. A few unrelated words work well, such as “harbour lemon bicycle tram”. Nobody can recover it for you, not even OX.
            </span>
            <FieldError id="err-pass" message={errors.pass} />
          </div>
          <div className="field">
            <label htmlFor="ob-confirm">Repeat the passphrase</label>
            <input id="ob-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={errors.confirm ? 'true' : 'false'} aria-describedby="err-confirm" />
            <FieldError id="err-confirm" message={errors.confirm} />
          </div>
          <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy} busyLabel="Creating key…">
            <Icon name="key" />
            Create inbox key
          </BusyButton>
        </form>
      )}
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
        Under EU data-protection law (GDPR), your business is responsible for the leads you receive (you are the “data controller”). OX delivers them for you from servers in the EU (as your “processor”).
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
          <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel="Sending…">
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
  const h = useStepFocus();
  const [fp, setFp] = useState('');
  useEffect(() => {
    void keyFingerprint(partner.leadKey).then(setFp);
  }, [partner.leadKey]);
  return (
    <div className="stack align-start">
      <span className="logo logo-lg" aria-hidden="true">
        <Icon name="check" size="lg" />
      </span>
      <h1 tabIndex={-1} ref={h} className="auth-h1">
        Sent to OX for approval
      </h1>
      <p className="muted">
        OX’s partner team checks your details. Once approved, your business appears in the OX app with its next update, and customers can start sending you leads. You can explore the portal in the meantime.
      </p>
      <ol className="timeline w-full">
        <li>
          <span className="tl-dot">
            <Icon name="check" />
          </span>
          <div>
            <div className="tl-title">Business details</div>
            <div className="tl-sub">
              {partner.displayName} · <span className="mono">{partner.id}</span>
            </div>
          </div>
        </li>
        <li>
          <span className="tl-dot">
            <Icon name="check" />
          </span>
          <div>
            <div className="tl-title">Inbox key created and recovery file saved</div>
            <div className="tl-sub mono">{fp}</div>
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
            <div className="tl-sub">After OX approval, with the next OX app update</div>
          </div>
        </li>
      </ol>
      <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate('/overview')}>
        Go to the portal
        <Icon name="chev-r" size="sm" />
      </button>
    </div>
  );
}
