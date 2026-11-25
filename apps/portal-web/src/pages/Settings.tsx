import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useMatch } from 'react-router';
import { createPartnerKeys, MIN_PASSPHRASE, wrapPartnerKeys, type PartnerKeys, type WrappedKeys } from '@ox-portal/portal-core';
import { useShell } from '../app/Shell';
import { api, ApiError, errorMessage } from '../lib/api';
import { download } from '../lib/download';
import { fmtDate, fmtWhen } from '../lib/format';
import { OBLIGATIONS, OBLIGATION_TEXT } from '../lib/obligations';
import { can, ROLE_LABEL, type CatalogStatus, type Member, type Partner, type Role, type Team } from '../lib/types';
import { useData } from '../state/data';
import { useSession, useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, CopyButton, FieldError, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';
import { keyFingerprint, saveRecoveryKit } from './Setup';

const TABS = [
  { id: 'catalog', label: 'Business listing' },
  { id: 'keys', label: 'Inbox security' },
  { id: 'team', label: 'Team' },
  { id: 'agreement', label: 'Agreement & data' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export const CATALOG_STATUS: Record<CatalogStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Not sent to OX', cls: 'pill pill-dashed' },
  SUBMITTED: { label: 'Waiting for OX approval', cls: 'pill pill-outline' },
  IN_CATALOG: { label: 'Listed in the OX app', cls: 'pill pill-strong' },
  CHANGE_REQUESTED: { label: 'Change waiting for the next OX app update', cls: 'pill pill-dashed' },
};

/** FR-24..FR-26. */
export function Settings() {
  usePageTitle('Settings');
  const match = useMatch('/settings/:tab');
  const tab: Tab = TABS.some((t) => t.id === match?.params.tab) ? (match!.params.tab as Tab) : 'catalog';
  return (
    <>
      <PageHead title="Settings" sub="Your business listing in the OX app, inbox security, team and agreement." />
      <nav className="tabs" aria-label="Settings sections">
        {TABS.map((t) => (
          <Link key={t.id} to={`/settings/${t.id}`} aria-current={t.id === tab ? 'page' : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'catalog' ? <CatalogTab /> : tab === 'keys' ? <KeysTab /> : tab === 'team' ? <TeamTab /> : <AgreementTab />}
    </>
  );
}

function useFingerprint(key: string | null | undefined) {
  const [fp, setFp] = useState('');
  useEffect(() => {
    let live = true;
    void keyFingerprint(key ?? null).then((f) => live && setFp(f));
    return () => {
      live = false;
    };
  }, [key]);
  return fp;
}

type Entry = { entry: { id: string; displayName: string; merchantAliases: string[]; purpose: string; leadKey: string; receiptKey: string; campaigns: string[] } };

function CatalogTab() {
  const data = useData();
  const user = useUser();
  const { authState } = useSession();
  const { toast } = useFeedback();
  const p = data.partner!;
  const [entry, setEntry] = useState<Entry['entry'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [shipping, setShipping] = useState(false);
  const leadFp = useFingerprint(p.leadKey);
  const receiptFp = useFingerprint(p.receiptKey);
  const status = CATALOG_STATUS[p.catalogStatus];

  const load = useCallback(async () => {
    try {
      setEntry((await api<Entry>('GET', '/api/partner/catalog-entry')).entry);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, data.campaigns]);

  const ship = async () => {
    setShipping(true);
    try {
      await api('POST', '/api/dev/catalog-shipped');
      await data.reload();
      toast('Development only: your listing and submitted campaigns are now marked as approved and in the OX app.', 'flask');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setShipping(false);
    }
  };

  return (
    <div className="grid-2">
      <section className="card card-pad stack" aria-labelledby="ce-h">
        <div className="row-between">
          <h2 id="ce-h">How your business appears in OX</h2>
          <span className={status.cls}>{status.label}</span>
        </div>
        <p className="small muted">OX approves every business before it appears in the OX app, and the app accepts only approved businesses. Changes reach customers with OX app updates, not instantly.</p>
        {error ? (
          <LoadError message={error} onRetry={() => void load()} />
        ) : (
          <dl className="facts">
            <dt>Name customers see</dt>
            <dd>{p.displayName}</dd>
            <dt>Business ID</dt>
            <dd className="mono">{p.id}</dd>
            <dt>Names on card statements</dt>
            <dd>
              <div className="chips">
                {p.merchantAliases.map((a) => (
                  <span className="tag mono" key={a}>
                    {a}
                  </span>
                ))}
              </div>
              <span className="hint">How the OX app recognises purchases at your business, privately on the customer’s phone.</span>
            </dd>
            <dt>Purpose of your offers</dt>
            <dd>{p.purpose}</dd>
            <dt>Campaigns</dt>
            <dd>
              {entry?.campaigns.length ? (
                <div className="chips">
                  {entry.campaigns.map((c) => (
                    <span className="tag mono" key={c}>
                      {c}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="muted">None sent to OX yet</span>
              )}
            </dd>
            <dt>Inbox security code</dt>
            <dd className="mono small">{leadFp}</dd>
            <dt>Receipt security code</dt>
            <dd className="mono small">{receiptFp}</dd>
          </dl>
        )}
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={() => setRequesting(true)}>
            <Icon name="edit" />
            Request a change
          </button>
          {entry ? (
            <button type="button" className="btn btn-ghost" onClick={() => download(`ox-listing-${p.id}.json`, JSON.stringify(entry, null, 2))}>
              <Icon name="download" />
              Download listing (for OX)
            </button>
          ) : null}
        </div>
        {authState?.devLogin && can.manage(user.role) ? (
          <div className="dev-box">
            <strong className="small">Development only</strong>
            <p className="small muted">Pretends that OX has approved your listing and campaigns and released an app update, so you can test the next steps.</p>
            <BusyButton type="button" className="btn btn-outline btn-sm" busy={shipping} busyLabel="Marking…" onClick={() => void ship()}>
              <Icon name="flask" size="sm" />
              Mark as approved
            </BusyButton>
          </div>
        ) : null}
      </section>
      <section className="card card-pad stack" aria-labelledby="bd-h">
        <h2 id="bd-h">Business details</h2>
        <dl className="facts">
          <dt>Responsible for leads (data controller)</dt>
          <dd>{p.displayName}</dd>
          <dt>Connection to OX</dt>
          <dd>{p.relayConnected ? 'Connected. New leads can arrive.' : 'Not connected yet, so leads can’t arrive. Contact your OX partner contact.'}</dd>
          <dt>Inbox key created</dt>
          <dd>{p.keyCreatedAt ? fmtDate(p.keyCreatedAt, true) : '–'}</dd>
        </dl>
        <Note icon="info">Changes to your listing reach customers with OX app updates, which can take a few weeks. Plan name changes ahead.</Note>
      </section>
      {requesting ? <ChangeRequestDialog partner={p} onClose={() => setRequesting(false)} /> : null}
    </div>
  );
}

/** There is no API for change requests yet, so the request is saved as a file to send to OX. */
function ChangeRequestDialog({ partner, onClose }: { partner: Partner; onClose: () => void }) {
  const { toast } = useFeedback();
  const [what, setWhat] = useState('Name customers see');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (!detail.trim()) {
      setError('Describe the change.');
      document.getElementById('cc-detail')?.focus();
      return;
    }
    download(`ox-listing-change-request-${partner.id}.json`, JSON.stringify({ schema: 'catalog-change-request.v1', partnerId: partner.id, change: what, details: detail.trim(), createdAt: new Date().toISOString() }, null, 2));
    onClose();
    toast('Change request saved to your downloads. Email it to your OX partner contact.', 'download');
  };
  return (
    <Modal
      title="Request a change to your listing"
      subtitle="OX’s partner team reviews changes. Approved changes reach customers with the next OX app update."
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            <Icon name="download" />
            Save request
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="cc-what">What should change?</label>
        <select id="cc-what" className="select" value={what} onChange={(e) => setWhat(e.target.value)}>
          <option>Name customers see</option>
          <option>Names on card statements</option>
          <option>Purpose of your offers</option>
          <option>Remove a campaign</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="cc-detail">Details</label>
        <textarea id="cc-detail" className="textarea" value={detail} onChange={(e) => setDetail(e.target.value)} aria-invalid={error ? 'true' : 'false'} aria-describedby="err-cc" />
        <FieldError id="err-cc" message={error} />
      </div>
      <Note icon="info">The portal can’t send requests to OX directly yet. It saves your request as a file for you to email to your OX partner contact.</Note>
    </Modal>
  );
}

function KeysTab() {
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const { requireUnlocked } = useShell();
  const { toast } = useFeedback();
  const p = data.partner!;
  const owner = can.manage(user.role);
  const leadFp = useFingerprint(p.leadKey);
  const [rotating, setRotating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [kitBusy, setKitBusy] = useState(false);

  const toggleAuto = async () => {
    setSaving(true);
    try {
      const r = await api<{ partner: Partner }>('PATCH', '/api/partner/settings', { autoReceipt: !p.autoReceipt });
      data.setPartner(r.partner);
      toast(r.partner.autoReceipt ? 'Receipts will be confirmed automatically when new leads arrive and the inbox is unlocked.' : 'Receipts will be confirmed when someone opens each lead.', 'receipt');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSaving(false);
    }
  };

  const kit = async () => {
    setKitBusy(true);
    try {
      const w = await api<{ wrappedKeys: WrappedKeys; leadKey: string; receiptKey: string }>('GET', '/api/partner/keys/wrapped');
      saveRecoveryKit(p.id, w.wrappedKeys, w, p.keyCreatedAt ?? Date.now());
      toast('Recovery file saved to your downloads. It’s locked with your inbox passphrase; keep it somewhere safe.', 'download');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setKitBusy(false);
    }
  };

  return (
    <div className="grid-2">
      <section className="card card-pad stack" aria-labelledby="k-h">
        <div className="row-between">
          <h2 id="k-h">Inbox key</h2>
          <span className="pill">
            <Icon name={vault.unlocked ? 'unlock' : 'lock'} />
            {vault.unlocked ? 'Unlocked in this browser' : 'Locked'}
          </span>
        </div>
        <p className="small muted">Customers’ phones lock each lead so that only this key can open it. Your passphrase protects the key; OX and the portal server can never use it.</p>
        <div className="field">
          <span className="label">Security code</span>
          <div className="fingerprint" data-testid="key-fingerprint">
            {leadFp}
          </div>
          <span className="hint">Identifies your inbox key. It should match the code in your business listing{p.keyCreatedAt ? ` · created ${fmtDate(p.keyCreatedAt, true)}` : ''}.</span>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (vault.unlocked) {
                vault.lock();
                toast('Inbox locked. Leads stay hidden until someone unlocks it with the passphrase.', 'lock');
              } else requireUnlocked();
            }}
          >
            <Icon name={vault.unlocked ? 'lock' : 'unlock'} />
            {vault.unlocked ? 'Lock inbox' : 'Unlock inbox'}
          </button>
          <BusyButton type="button" className="btn btn-ghost" busy={kitBusy} busyLabel="Preparing…" onClick={() => void kit()}>
            <Icon name="download" />
            Save recovery file
          </BusyButton>
          {owner ? (
            <button type="button" className="btn btn-ghost" onClick={() => setRotating(true)}>
              <Icon name="refresh" />
              Replace inbox key…
            </button>
          ) : null}
        </div>
        <div className="row-between settings-switch">
          <div className="grow">
            <div className="fw-600" id="ar-l">
              Confirm receipts automatically
            </div>
            <div className="small muted" id="ar-d">
              Confirm receipt as soon as a new lead arrives in an unlocked inbox, instead of when someone opens it. Customers then see “Received” sooner.{owner ? '' : ' Only an Owner can change this.'}
            </div>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            id="autoReceipt"
            aria-checked={p.autoReceipt}
            aria-labelledby="ar-l"
            aria-describedby="ar-d"
            disabled={!owner}
            aria-busy={saving || undefined}
            onClick={() => {
              if (!saving) void toggleAuto();
            }}
          />
        </div>
      </section>
      <section className="card" aria-labelledby="dv-h">
        <div className="card-head">
          <h2 id="dv-h">Where the inbox is unlocked</h2>
        </div>
        <ul className="list mt-8">
          <li>
            <div className="list-row">
              <span className="avatar-seal">
                <Icon name="laptop" size="sm" />
              </span>
              <div className="grow">
                <div className="fw-600">
                  This browser <span className="tag">This device</span>
                </div>
                <div className="xs muted">{vault.unlocked ? 'Unlocked now. Locks itself after 15 minutes without activity, and when you sign out.' : 'Locked.'}</div>
              </div>
            </div>
          </li>
        </ul>
        <div className="card-section stack-sm">
          <p className="small muted">
            Any team member can unlock the inbox in their own browser with the passphrase. An unlocked inbox stays open only in that browser tab, and nothing readable is saved on the computer.
          </p>
          <p className="small muted">The portal can’t list other browsers yet. If someone who knows the passphrase leaves, or the passphrase may have been shared, replace the inbox key and choose a new passphrase.</p>
          <details className="help-details">
            <summary>Forgotten the passphrase?</summary>
            <p className="small muted mt-8">
              Nobody can reset or recover it, not even OX. If no one on the team knows it, an Owner can replace the inbox key with a new passphrase. New leads then work again, but leads already received stay unreadable.
            </p>
          </details>
        </div>
      </section>
      {rotating ? <RotateKeyDialog partner={p} onClose={() => setRotating(false)} /> : null}
    </div>
  );
}

/** Rotation (privacy-and-security §2): a new key pair made here, a new catalog entry request. */
function RotateKeyDialog({ partner, onClose }: { partner: Partner; onClose: () => void }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ pass?: string; confirm?: string; kit?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ keys: PartnerKeys; wrapped: WrappedKeys; leadKey: string; receiptKey: string; fp: string } | null>(null);
  const [kitSaved, setKitSaved] = useState(false);
  const [ticked, setTicked] = useState(false);
  const pending = (data.leads ?? []).filter((l) => l.status === 'SEALED').length + (data.deletions ?? []).filter((d) => d.status === 'SEALED' || d.status === 'OPEN').length;
  const createdAt = useRef(Date.now());

  const create = async () => {
    const er: typeof errors = {};
    if (pass.length < MIN_PASSPHRASE) er.pass = `Use at least ${MIN_PASSPHRASE} characters.`;
    else if (confirm !== pass) er.confirm = 'The passphrases don’t match.';
    setErrors(er);
    if (er.pass || er.confirm) return document.getElementById(er.pass ? 'rk-pass' : 'rk-confirm')?.focus();
    setBusy(true);
    try {
      const k = createPartnerKeys();
      const wrapped = await wrapPartnerKeys(k, pass);
      setMade({ keys: { partnerId: partner.id, leadPrivateKey: k.leadPrivateKey, receiptPrivateKey: k.receiptPrivateKey }, wrapped, leadKey: k.leadKey, receiptKey: k.receiptKey, fp: await keyFingerprint(k.leadKey) });
      setPass('');
      setConfirm('');
      requestAnimationFrame(() => document.getElementById('rk-kit')?.focus());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const replace = async () => {
    if (!made) return;
    if (!kitSaved || !ticked) {
      setErrors({ kit: kitSaved ? 'Confirm that you’ve stored the new recovery file.' : 'Save the new recovery file first.' });
      return document.getElementById(kitSaved ? 'rk-tick' : 'rk-kit')?.focus();
    }
    setBusy(true);
    try {
      const r = await api<{ partner: Partner }>('PUT', '/api/partner/keys', { leadKey: made.leadKey, receiptKey: made.receiptKey, wrappedKeys: made.wrapped });
      vault.adopt(made.keys);
      data.setPartner(r.partner);
      onClose();
      toast('New inbox key in place. Customers’ phones start using it after OX approval and the next OX app update.', 'key');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Replace your inbox key?"
      onClose={onClose}
      onSubmit={() => void (made ? replace() : create())}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel={made ? 'Replacing…' : 'Creating key…'}>
            {made ? 'Replace inbox key' : 'Create new key'}
          </BusyButton>
        </>
      }
    >
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      {!made ? (
        <>
          <p>
            Do this if the passphrase is forgotten, or may be known to someone who shouldn’t have it. You choose a new passphrase, and OX is told about the new key. Until customers install the next OX app update, their phones keep
            using the current key.
          </p>
          <Note icon="alert" alert>
            <strong>Leads you already have will become unreadable.</strong> So will leads and deletion requests that arrive for the current key.
            {pending ? ` ${pending} unopened lead${pending === 1 ? ' or request is' : 's or requests are'} waiting: handle ${pending === 1 ? 'it' : 'them'} first if you can.` : ' Check for new leads and handle everything waiting first, if you can.'}
          </Note>
          <div className="field">
            <label htmlFor="rk-pass">New passphrase</label>
            <input id="rk-pass" className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} aria-invalid={errors.pass ? 'true' : 'false'} aria-describedby="err-rk-pass" />
            <FieldError id="err-rk-pass" message={errors.pass} />
          </div>
          <div className="field">
            <label htmlFor="rk-confirm">Repeat the passphrase</label>
            <input id="rk-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={errors.confirm ? 'true' : 'false'} aria-describedby="err-rk-confirm" />
            <FieldError id="err-rk-confirm" message={errors.confirm} />
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <span className="label">New security code</span>
            <div className="fingerprint">{made.fp}</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            id="rk-kit"
            onClick={() => {
              saveRecoveryKit(partner.id, made.wrapped, made, createdAt.current);
              setKitSaved(true);
            }}
          >
            <Icon name="download" />
            {kitSaved ? 'New recovery file saved. Save again' : 'Save new recovery file'}
          </button>
          <label className="check">
            <input type="checkbox" id="rk-tick" checked={ticked} onChange={(e) => setTicked(e.target.checked)} aria-describedby="err-rk-kit" /> I’ve stored the new recovery file somewhere safe, away from this computer.
          </label>
          <FieldError id="err-rk-kit" message={errors.kit} />
        </>
      )}
    </Modal>
  );
}

function TeamTab() {
  const user = useUser();
  const { toast } = useFeedback();
  const owner = can.manage(user.role);
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [reauth, setReauth] = useState<{ member: Member; role: Role } | null>(null);

  const load = useCallback(async () => {
    try {
      setTeam(await api<Team>('GET', '/api/team'));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const changeRole = async (m: Member, role: Role) => {
    try {
      await api('PATCH', `/api/team/${m.id}`, { role });
      toast(`${m.displayName} is now ${ROLE_LABEL[role]}.`, 'users');
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REAUTHENTICATE') setReauth({ member: m, role });
      else {
        toast(errorMessage(e), 'alert');
        await load();
      }
    }
  };

  if (error && !team) return <LoadError message={error} onRetry={() => void load()} />;
  if (!team) return <Loading what="the team" />;

  return (
    <>
      <section className="card" aria-labelledby="tm-h">
        <div className="card-head">
          <h2 id="tm-h">Team members</h2>
          {owner ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setInviting(true)}>
              <Icon name="plus" size="sm" />
              Invite
            </button>
          ) : null}
        </div>
        <div className="table-wrap mt-8">
          <table className="table stackable">
            <caption className="sr-only">Team members</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Role</th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {team.members.map((m) => {
                const you = m.id === user.id;
                return (
                  <tr key={m.id}>
                    <td data-label="Name">
                      <strong>{m.displayName}</strong> {you ? <span className="tag">You</span> : null}
                    </td>
                    <td data-label="Email">{m.email}</td>
                    <td data-label="Role">
                      {you || !owner ? (
                        ROLE_LABEL[m.role]
                      ) : (
                        <>
                          <label className="sr-only" htmlFor={`role-${m.id}`}>
                            Role for {m.displayName}
                          </label>
                          <select id={`role-${m.id}`} className="select select-sm w-auto" value={m.role} onChange={(e) => void changeRole(m, e.target.value as Role)}>
                            {(['OWNER', 'STAFF', 'COMPLIANCE'] as const).map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABEL[r]}
                              </option>
                            ))}
                          </select>
                        </>
                      )}
                    </td>
                    <td className="actions">
                      {owner && !you ? (
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${m.displayName}`} onClick={() => setRemoving(m)}>
                          Remove
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {team.invites.map((i) => (
                <tr key={`inv-${i.email}`}>
                  <td data-label="Name">
                    <span className="pill pill-dashed">Invited</span>
                  </td>
                  <td data-label="Email">{i.email}</td>
                  <td data-label="Role">{ROLE_LABEL[i.role]}</td>
                  <td className="actions">
                    <span className="xs muted">Expires {fmtWhen(i.expiresAt)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="grid-3 mt-16" aria-label="Roles">
        {(
          [
            ['Owner', 'Everything: leads, offers, deletion requests, inbox security, team, business listing and the agreement. Sends campaigns to OX.'],
            ['Staff', 'Read leads, confirm receipts, send offers and draft campaigns.'],
            ['Compliance', 'Handle deletion requests and download the deletion log. Can’t read leads or offers.'],
          ] as const
        ).map(([r, t]) => (
          <div className="card card-pad" key={r}>
            <h3>{r}</h3>
            <p className="small muted mt-4">{t}</p>
          </div>
        ))}
      </section>
      {inviting ? (
        <InviteDialog
          onClose={() => {
            setInviting(false);
            void load();
          }}
        />
      ) : null}
      {removing ? (
        <RemoveMemberDialog
          member={removing}
          onClose={() => {
            setRemoving(null);
            void load();
          }}
        />
      ) : null}
      {reauth ? (
        <ReauthDialog
          onClose={() => {
            setReauth(null);
            void load();
          }}
          onDone={async () => {
            const r = reauth;
            setReauth(null);
            await changeRole(r.member, r.role);
          }}
        />
      ) : null}
    </>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'STAFF' | 'COMPLIANCE'>('STAFF');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const submit = async () => {
    if (link) return onClose();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      document.getElementById('iv-email')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ invite: string; expiresAt: number }>('POST', '/api/team/invites', { email: email.trim(), role });
      setLink({ url: `${location.origin}/invite/${r.invite}`, expiresAt: r.expiresAt });
    } catch (e) {
      setError(errorMessage(e));
      document.getElementById('iv-email')?.focus();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Invite a team member"
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        link ? (
          <button type="submit" className="btn btn-primary">
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel="Creating invitation…">
              Create invitation
            </BusyButton>
          </>
        )
      }
    >
      {link ? (
        <>
          <p>
            Send this link to <strong>{email.trim()}</strong> yourself; the portal doesn’t send emails. It works once, until {fmtWhen(link.expiresAt)}. Copy it now: it won’t be shown again.
          </p>
          <div className="field">
            <span className="label">Invitation link</span>
            <CopyButton value={link.url} label="invitation link" />
          </div>
          <Note icon="key">
            <strong>They’ll also need the inbox passphrase</strong> to read leads or handle deletion requests. Tell them in person or by phone, never in the same message as this link.
          </Note>
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="iv-email">Work email</label>
            <input id="iv-email" type="email" className="input" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error ? 'true' : 'false'} aria-describedby="err-ivemail" />
            <FieldError id="err-ivemail" message={error} />
          </div>
          <div className="field">
            <label htmlFor="iv-role">Role</label>
            <select id="iv-role" className="select" value={role} onChange={(e) => setRole(e.target.value as 'STAFF' | 'COMPLIANCE')} aria-describedby="iv-role-h">
              <option value="STAFF">Staff</option>
              <option value="COMPLIANCE">Compliance</option>
            </select>
            <span className="hint" id="iv-role-h">
              Staff read leads and send offers. Compliance handles deletion requests without reading leads. To add an Owner, invite them first, then change their role.
            </span>
          </div>
        </>
      )}
    </Modal>
  );
}

function RemoveMemberDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api('DELETE', `/api/team/${member.id}`);
      onClose();
      toast(`${member.displayName} removed.`, 'users');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Remove ${member.displayName}?`}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-danger" busy={busy} busyLabel="Removing…">
            Remove
          </BusyButton>
        </>
      }
    >
      <p>They can no longer sign in to the portal. If they knew the inbox passphrase, also replace the inbox key and choose a new passphrase in Settings, Inbox security.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

/** Making someone Owner needs a sign-in in the last few minutes (Q6). */
function ReauthDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const { reauthenticate, authState } = useSession();
  const [busy, setBusy] = useState<null | 'passkey' | 'dev'>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (mode: 'passkey' | 'dev') => {
    setBusy(mode);
    setError(null);
    try {
      await reauthenticate(mode);
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };
  return (
    <Modal
      title="Confirm it’s you"
      subtitle="Making someone an Owner gives them every permission, so sign in again first."
      onClose={onClose}
      onSubmit={() => void run('passkey')}
      busy={busy !== null}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {authState?.devLogin ? (
            <BusyButton type="button" className="btn btn-outline" busy={busy === 'dev'} busyLabel="Signing in…" onClick={() => void run('dev')}>
              Development sign-in
            </BusyButton>
          ) : null}
          <BusyButton type="submit" className="btn btn-primary" busy={busy === 'passkey'} busyLabel="Waiting for passkey…">
            <Icon name="key" />
            Sign in with passkey
          </BusyButton>
        </>
      }
    >
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : (
        <p>Use your passkey. The role change is applied straight after.</p>
      )}
    </Modal>
  );
}

function AgreementTab() {
  const { partner } = useData();
  const p = partner!;
  return (
    <div className="grid-2">
      <section className="card card-pad stack" aria-labelledby="ag-h">
        <div className="row-between">
          <h2 id="ag-h">Partner agreement</h2>
          {p.agreementAcceptedAt ? (
            <span className="pill pill-strong">
              <Icon name="check" />
              Accepted
            </span>
          ) : (
            <span className="pill pill-dashed">Not accepted</span>
          )}
        </div>
        <dl className="facts">
          <dt>Accepted</dt>
          <dd>{p.agreementAcceptedAt ? `${fmtDate(p.agreementAcceptedAt, true)}, by the Owner` : '–'}</dd>
          <dt>Your business</dt>
          <dd>Responsible for the leads you receive (“data controller” under GDPR)</dd>
          <dt>OX</dt>
          <dd>Delivers leads for you from servers in the EU (“processor”)</dd>
        </dl>
        <h3>You agreed to</h3>
        <ul className="small agree-list">
          {OBLIGATIONS.map((o) => (
            <li key={o}>{OBLIGATION_TEXT[o]}</li>
          ))}
        </ul>
        <p className="xs muted">Draft wording, to be confirmed by legal counsel under Cyprus and EU law (GDPR) before launch.</p>
      </section>
      <section className="card card-pad stack" aria-labelledby="rt-h">
        <h2 id="rt-h">How long data is kept</h2>
        <div className="field">
          <span className="label">At OX, on the way to you</span>
          <p className="small">
            Leads are deleted as soon as you receive them, or after <strong>30 days</strong> if nobody checks. Your offers stay available to the customer for up to 30 days. The same for every business.
          </p>
        </div>
        <div className="field">
          <span className="label">In this portal</span>
          <p className="small">Leads (locked) and your offers stay until you delete them or a deletion request removes them. The readable text is never saved; it exists only while the inbox is unlocked in a browser tab.</p>
        </div>
        <div className="field">
          <span className="label">Deletion requests</span>
          <p className="small">Due one month after they arrive (deadline to be confirmed by legal counsel).</p>
        </div>
        <Note icon="info">A deletion request always comes first: it overrides these periods.</Note>
      </section>
    </div>
  );
}
