import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useMatch } from 'react-router';
import {
  createPartnerKeys,
  kitAsWrapped,
  MIN_PASSPHRASE,
  parseRecoveryFile,
  restoreProof,
  rotateKeyring,
  unlockKeyring,
  wrapPartnerKeys,
  wrapPreviousKeys,
  type PartnerKeys,
  type RecoveryKit,
  type RestoreChallenge,
  type WrappedKeysResponse,
} from '@ox-portal/portal-core';
import { useShell } from '../app/Shell';
import { api, ApiError, errorMessage } from '../lib/api';
import { LOCK_CHOICES, lockLabel, notificationsSupported, type LockMinutes } from '../lib/device';
import { download } from '../lib/download';
import { fmtDate, fmtDayWords, fmtWhen } from '../lib/format';
import { OBLIGATIONS, OBLIGATION_TEXT } from '../lib/obligations';
import { can, ROLE_LABEL, type AccessStatus, type CatalogStatus, type ComplianceEntry, type Member, type Partner, type Role, type Team, type TeamAccess, type TeamAccessMember } from '../lib/types';
import { useData } from '../state/data';
import { useSession, useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, CopyButton, FieldError, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';
import { THEME_LABEL, useTheme, type Theme } from '../ui/theme';
import { NotAllowed, NotFound } from './NotFound';
import { PrivacyTasks } from './PrivacyTasks';
import { keyFingerprint, saveBackupFile } from './Setup';

type Section = 'business' | 'team' | 'security' | 'privacy' | 'agreement' | 'device';
const SECTIONS: { id: Section; label: string; sub: string; icon: IconName; allowed: (r: Role) => boolean }[] = [
  { id: 'business', label: 'Business', sub: 'How you appear in the OX app', icon: 'file', allowed: () => true },
  { id: 'team', label: 'Team and access', sub: 'Who can use the portal and read customers’ messages', icon: 'users', allowed: () => true },
  { id: 'security', label: 'Security and backup', sub: 'Locking, passkeys, your backup file', icon: 'lock', allowed: () => true },
  { id: 'privacy', label: 'Privacy tasks', sub: 'Automatic handling, deletion requests, privacy log', icon: 'shield', allowed: can.handleDeletions },
  { id: 'agreement', label: 'Agreement and data', sub: 'What you agreed to, how long data is kept', icon: 'receipt', allowed: () => true },
  { id: 'device', label: 'This device', sub: 'Theme and notifications', icon: 'phone', allowed: () => true },
];

export const CATALOG_STATUS: Record<CatalogStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Not sent to OX', cls: 'pill pill-dashed' },
  SUBMITTED: { label: 'Waiting for OX approval', cls: 'pill pill-outline' },
  IN_CATALOG: { label: 'Listed in the OX app', cls: 'pill pill-strong' },
  CHANGE_REQUESTED: { label: 'Change waiting for the next OX update', cls: 'pill pill-dashed' },
};

/** Settings (redesign item 3): everything that isn't daily work, including team, security and compliance. */
export function Settings() {
  const match = useMatch('/settings/:section');
  const user = useUser();
  const known = SECTIONS.find((s) => s.id === match?.params.section);
  const section = known && known.allowed(user.role) ? known : undefined;
  usePageTitle(section ? section.label : 'Settings');
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
  }, [hash, section?.id]);

  if (known && !section) return <NotAllowed />;
  if (match?.params.section && !known) return <NotFound />;
  if (!section)
    return (
      <>
        <PageHead title="Settings" />
        <nav aria-label="Settings sections">
          <ul className="card list settings-list">
            {SECTIONS.filter((s) => s.allowed(user.role)).map((s) => (
              <li key={s.id}>
                <Link className="list-row" to={`/settings/${s.id}`}>
                  <span className="avatar-seal">
                    <Icon name={s.icon} size="sm" />
                  </span>
                  <span className="grow">
                    <span className="fw-600 block">{s.label}</span>
                    <span className="small muted">{s.sub}</span>
                  </span>
                  <Icon name="chev-r" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </>
    );

  return (
    <>
      <PageHead title={section.label} back={{ to: '/settings', label: 'Settings' }} />
      {section.id === 'business' ? <BusinessSection /> : null}
      {section.id === 'team' ? <TeamSection /> : null}
      {section.id === 'security' ? <SecuritySection /> : null}
      {section.id === 'privacy' ? <PrivacyTasks /> : null}
      {section.id === 'agreement' ? <AgreementSection /> : null}
      {section.id === 'device' ? <DeviceSection /> : null}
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

// ---- Business ---------------------------------------------------------------------------------

type Entry = { entry: { id: string; displayName: string; merchantAliases: string[]; purpose: string; leadKey: string; receiptKey: string; campaigns: string[] } };

function BusinessSection() {
  const data = useData();
  const user = useUser();
  const { authState } = useSession();
  const { toast } = useFeedback();
  const p = data.partner!;
  const [entry, setEntry] = useState<Entry['entry'] | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [shipping, setShipping] = useState(false);
  const status = CATALOG_STATUS[p.catalogStatus];

  useEffect(() => {
    api<Entry>('GET', '/api/partner/catalog-entry')
      .then((r) => setEntry(r.entry))
      .catch(() => setEntry(null));
  }, [data.campaigns]);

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
          <h2 id="ce-h">How you appear in OX</h2>
          <span className={status.cls}>{status.label}</span>
        </div>
        <p className="small muted">OX approves every business before it appears in the OX app. Changes reach customers with OX updates{data.nextOxUpdate ? ` (the next is expected ${fmtDayWords(Date.parse(data.nextOxUpdate.date))})` : ''}.</p>
        <dl className="facts">
          <dt>Name customers see</dt>
          <dd>{p.displayName}</dd>
          <dt>Names on card statements</dt>
          <dd>
            <div className="chips">
              {p.merchantAliases.map((a) => (
                <span className="tag" key={a}>
                  {a}
                </span>
              ))}
            </div>
            <span className="hint">How customers’ phones recognise purchases at your business, privately.</span>
          </dd>
          <dt>Purpose of your offers</dt>
          <dd>{p.purpose}</dd>
          <dt>Business ID</dt>
          <dd className="mono">{p.id}</dd>
          <dt>Connection to OX</dt>
          <dd>{p.relayConnected ? 'Connected. New customers can reach you.' : 'Not connected yet. Contact your OX partner contact.'}</dd>
        </dl>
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
            <p className="small muted">Pretends that OX has approved your listing and campaigns and released an update, so you can test the next steps.</p>
            <BusyButton type="button" className="btn btn-outline btn-sm" busy={shipping} busyLabel="Marking…" onClick={() => void ship()}>
              <Icon name="flask" size="sm" />
              Mark as approved
            </BusyButton>
          </div>
        ) : null}
      </section>
      <section className="card card-pad stack" aria-labelledby="bd-h">
        <h2 id="bd-h">Responsibility</h2>
        <dl className="facts">
          <dt>Responsible for customers’ messages (data controller)</dt>
          <dd>{p.displayName}</dd>
          <dt>Delivers them for you (processor)</dt>
          <dd>OX, from servers in the EU</dd>
        </dl>
        <Note icon="info">Changes to your listing reach customers with OX updates, which can take a few weeks. Plan name changes ahead.</Note>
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
      subtitle="OX reviews changes. Approved changes reach customers with the next OX update."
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

// ---- Team and access ----------------------------------------------------------------------------

export const ACCESS_LABEL: Record<AccessStatus, { label: string; cls: string }> = {
  GRANTED: { label: 'Has access', cls: 'pill pill-ok' },
  WAITING: { label: 'Waiting for access', cls: 'pill pill-alert' },
  NEEDS_UPDATE: { label: 'Needs access again', cls: 'pill pill-alert' },
  NO_ACCESS_KEY: { label: 'Uses the backup password', cls: 'pill pill-outline' },
};

function TeamSection() {
  const user = useUser();
  const data = useData();
  const vault = useVault();
  const { requireUnlocked } = useShell();
  const { toast } = useFeedback();
  const owner = can.manage(user.role);
  const [team, setTeam] = useState<Team | null>(null);
  const [access, setAccess] = useState<TeamAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [revoking, setRevoking] = useState<TeamAccessMember | null>(null);
  const [reauth, setReauth] = useState<{ member: Member; role: Role } | null>(null);
  const [granting, setGranting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTeam(await api<Team>('GET', '/api/team'));
      if (owner) setAccess(await api<TeamAccess>('GET', '/api/team/access'));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [owner]);
  useEffect(() => {
    void load();
  }, [load, data.tick, vault.unlocked]);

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

  const give = (a: TeamAccessMember) =>
    requireUnlocked(async () => {
      if (!a.accessKey) return;
      setGranting(a.userId);
      try {
        await vault.grantAccess(a.userId, a.accessKey.publicKey);
        toast(`${a.displayName} now has access.`, 'users');
        await load();
      } catch (e) {
        toast(errorMessage(e), 'alert');
      } finally {
        setGranting(null);
      }
    });

  if (error && !team) return <LoadError message={error} onRetry={() => void load()} />;
  if (!team) return <Loading what="the team" />;
  const accessOf = (id: string) => access?.members.find((m) => m.userId === id);
  const mine = vault.access;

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
                <th scope="col">Role</th>
                <th scope="col">Access to messages</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {team.members.map((m) => {
                const you = m.id === user.id;
                const a = accessOf(m.id);
                const status: AccessStatus | null = a?.status ?? (you ? (mine?.status ?? null) : null);
                return (
                  <tr key={m.id} data-testid="member-row">
                    <td data-label="Name">
                      <strong>{m.displayName}</strong> {you ? <span className="tag">You</span> : null}
                      <div className="xs muted">{m.email}</div>
                    </td>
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
                    <td data-label="Access">{status ? <span className={ACCESS_LABEL[status].cls}>{ACCESS_LABEL[status].label}</span> : <span className="muted">–</span>}</td>
                    <td className="actions">
                      <div className="row">
                        {owner && a?.accessKey && (a.status === 'WAITING' || a.status === 'NEEDS_UPDATE') ? (
                          <BusyButton type="button" className="btn btn-primary btn-sm" busy={granting === a.userId} busyLabel="Giving access…" aria-label={`Give ${m.displayName} access`} onClick={() => give(a)}>
                            Give access
                          </BusyButton>
                        ) : null}
                        {owner && !you && a?.grant ? (
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove access for ${m.displayName}`} onClick={() => setRevoking(a)}>
                            Remove access
                          </button>
                        ) : null}
                        {owner && !you ? (
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${m.displayName} from the team`} onClick={() => setRemoving(m)}>
                            Remove
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {team.invites.map((i) => (
                <tr key={`inv-${i.email}`}>
                  <td data-label="Name">
                    <span className="pill pill-dashed">Invited</span>
                    <div className="xs muted">{i.email}</div>
                  </td>
                  <td data-label="Role">{ROLE_LABEL[i.role]}</td>
                  <td data-label="Access">
                    <span className="muted">After they join</span>
                  </td>
                  <td className="actions">
                    <span className="xs muted">Expires {fmtWhen(i.expiresAt)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="mt-16">
        <Note icon="key">
          <strong>How access works.</strong> Everyone signs in with their own passkey (face, fingerprint or screen lock). The first time someone joins, the Owner taps “Give access” once; after that their passkey unlocks the
          inbox by itself. No password to share.
        </Note>
      </div>
      <section className="grid-3 mt-16" aria-label="Roles">
        {(
          [
            ['Owner', 'Everything: customers, offers, codes, campaigns, team, security, privacy tasks and the business listing.'],
            ['Staff', 'Customers, offers and codes at the counter. Can prepare campaign drafts.'],
            ['Compliance', 'Deletion requests and the privacy log. Can’t read customers’ messages or offers.'],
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
      {revoking ? (
        <RevokeAccessDialog
          member={revoking}
          onClose={() => {
            setRevoking(null);
            void load();
          }}
        />
      ) : null}
      {reauth ? (
        <ReauthDialog
          why="Making someone an Owner gives them every permission, so sign in again first."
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
          <Note icon="key">When they’ve joined with their passkey, they appear on your Home screen with a “Give access” button. One tap, and they can read customers’ messages. Nothing else to share.</Note>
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
              Staff handle customers, offers and codes. Compliance handles deletion requests without reading messages. To add an Owner, invite them first, then change their role.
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
      <p>They can no longer sign in, and their access to customers’ messages is removed.</p>
      <Note icon="info">
        If they might have kept a copy of the inbox on their device (for example a former employee), also use <strong>Replace inbox key</strong> in Security and backup. Removing access can’t erase what a device already unlocked.
      </Note>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

function RevokeAccessDialog({ member, onClose }: { member: TeamAccessMember; onClose: () => void }) {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api('DELETE', `/api/team/${encodeURIComponent(member.userId)}/grant`);
      onClose();
      toast(`Access removed. If ${member.displayName} might have kept a copy on their device, also replace the inbox key in Security and backup.`, 'users', 10_000);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Remove access for ${member.displayName}?`}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-danger" busy={busy} busyLabel="Removing…">
            Remove access
          </BusyButton>
        </>
      }
    >
      <p>They stay on the team but can no longer unlock customers’ messages. You can give access again later.</p>
      <Note icon="info">Removing access can’t erase keys a device already unlocked. For a former employee, also use Replace inbox key.</Note>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

/** Some changes need a sign-in in the last few minutes (Q6, restore, retiring an older key). */
export function ReauthDialog({ why, onClose, onDone }: { why: string; onClose: () => void; onDone: () => Promise<void> }) {
  const { reauthenticate, authState, usedPasskey } = useSession();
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
      subtitle={why}
      onClose={onClose}
      onSubmit={() => void run(authState?.devLogin && !usedPasskey ? 'dev' : 'passkey')}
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
          <BusyButton type="button" className="btn btn-primary" busy={busy === 'passkey'} busyLabel="Waiting for passkey…" onClick={() => void run('passkey')}>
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
        <p>Use your passkey. The change is applied straight after.</p>
      )}
    </Modal>
  );
}

// ---- Security and backup ------------------------------------------------------------------------

function SecuritySection() {
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const { requireUnlocked } = useShell();
  const { toast } = useFeedback();
  const p = data.partner!;
  const owner = can.manage(user.role);
  const leadFp = useFingerprint(p.leadKey);
  const receiptFp = useFingerprint(p.receiptKey);
  const [dialog, setDialog] = useState<null | 'restore' | 'replace'>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [setUpBusy, setSetUpBusy] = useState(false);
  const [retiring, setRetiring] = useState<number | null>(null);
  const [reauthFor, setReauthFor] = useState<number | null>(null);
  const a = vault.access;

  const backup = async () => {
    setBackupBusy(true);
    try {
      const w = await api<WrappedKeysResponse>('GET', '/api/partner/keys/wrapped');
      saveBackupFile(p.id, w, p.keyCreatedAt ?? Date.now());
      toast('Backup file saved to your downloads. Keep it somewhere safe, away from this device.', 'download');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setBackupBusy(false);
    }
  };

  const setUpPasskey = async () => {
    setSetUpBusy(true);
    try {
      const r = await vault.setUpPasskeyUnlock();
      toast(
        r === 'OK'
          ? 'Your passkey unlocks the inbox on this device.'
          : r === 'WAITING'
            ? owner
              ? 'Your passkey is set up. It works after your next unlock with the backup password.'
              : 'Your passkey is set up. The Owner now needs to give you access.'
            : r === 'CANCELLED'
              ? 'Cancelled.'
              : 'This device can’t unlock with a passkey. Keep using the backup password.',
        r === 'OK' || r === 'WAITING' ? 'key' : 'info',
      );
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSetUpBusy(false);
    }
  };

  const retire = async (version: number) => {
    setRetiring(version);
    try {
      await api('DELETE', `/api/partner/keys/previous/${version}`);
      await data.reload('partner');
      toast('The older key is no longer used. Customers who wrote before the change can’t be read any more.', 'key');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REAUTHENTICATE') setReauthFor(version);
      else toast(errorMessage(e), 'alert');
    } finally {
      setRetiring(null);
    }
  };

  return (
    <div className="stack">
      <section className="card card-pad stack" aria-labelledby="lk-h">
        <div className="row-between">
          <h2 id="lk-h">Locking</h2>
          <span className="pill">
            <Icon name={vault.unlocked ? 'unlock' : 'lock'} />
            {vault.unlocked ? 'Unlocked on this device' : 'Locked'}
          </span>
        </div>
        <p className="small muted">Customers’ messages can be read only on a device where someone unlocked the inbox. Nothing readable is saved on the device or on any server.</p>
        <div className="field">
          <label htmlFor="lock-after">Lock when I step away, after</label>
          <select id="lock-after" className="select w-auto" value={vault.lockMinutes} onChange={(e) => vault.setLockMinutes(Number(e.target.value) as LockMinutes)} aria-describedby="lock-after-h">
            {LOCK_CHOICES.map((n) => (
              <option key={n} value={n}>
                {lockLabel(n)} without use
              </option>
            ))}
          </select>
          <span className="hint" id="lock-after-h">
            You’ll see a warning a minute before. It also locks when you sign out. This choice applies to this device.
          </span>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (vault.unlocked) {
                vault.lock();
                toast('Inbox locked.', 'lock');
              } else requireUnlocked();
            }}
          >
            <Icon name={vault.unlocked ? 'lock' : 'unlock'} />
            {vault.unlocked ? 'Lock now' : 'Unlock'}
          </button>
        </div>
      </section>

      <section className="card card-pad stack" aria-labelledby="pk-h">
        <h2 id="pk-h">Your passkey</h2>
        {a?.accessKey ? (
          <p data-testid="passkey-status">
            {a.status === 'GRANTED'
              ? 'Your passkey unlocks the inbox. No password needed.'
              : a.status === 'WAITING'
                ? owner
                  ? 'Your passkey is set up. Unlock once with the backup password to finish.'
                  : 'Your passkey is set up. Waiting for the Owner to give you access.'
                : 'Your access needs renewing after a key change. It’s renewed automatically the next time an Owner unlocks.'}
          </p>
        ) : (
          <>
            <p data-testid="passkey-status">You unlock with the backup password. If this device has a passkey for the portal, you can use it instead.</p>
            <div className="row">
              <BusyButton type="button" className="btn btn-secondary" busy={setUpBusy} busyLabel="Waiting for your passkey…" onClick={() => void setUpPasskey()}>
                <Icon name="key" />
                Unlock with my passkey from now on
              </BusyButton>
            </div>
          </>
        )}
      </section>

      <section className="card card-pad stack" aria-labelledby="bk-h" id="restore">
        <h2 id="bk-h">Backup</h2>
        <p className="small muted">
          The backup file is a copy of your inbox key, locked with the backup password. With both, an Owner can restore access if the portal’s copy is ever lost. Keep the file away from this device, for example on a USB stick in the office safe.
        </p>
        <div className="row">
          <BusyButton type="button" className="btn btn-secondary" busy={backupBusy} busyLabel="Preparing…" onClick={() => void backup()}>
            <Icon name="download" />
            Save a backup file
          </BusyButton>
          {owner ? (
            <button type="button" className="btn btn-ghost" onClick={() => setDialog('restore')}>
              <Icon name="upload" />
              Restore from backup file
            </button>
          ) : null}
        </div>
      </section>

      {owner ? (
        <section className="card card-pad stack" aria-labelledby="rk-h">
          <h2 id="rk-h">Replace inbox key</h2>
          <p className="small muted">
            Do this if a former team member may have kept a copy of the inbox, or if the backup password may be known to someone who shouldn’t have it. Customers who already wrote to you stay readable for 30 days after OX’s next update
            delivers the new key; the portal keeps the older key until then.
          </p>
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => requireUnlocked(() => setDialog('replace'))}>
              <Icon name="refresh" />
              Replace inbox key…
            </button>
          </div>
          {p.previousKeyVersions.length ? (
            <div className="stack-sm">
              <h3>Older keys still in use</h3>
              <ul className="list">
                {p.previousKeyVersions.map((v) => (
                  <li key={v.version} className="row-between list-li">
                    <span className="small">
                      Replaced {fmtDate(v.replacedAt, true)}. Kept {v.retireAfter ? `until ${fmtDayWords(v.retireAfter)}` : 'until 30 days after the next OX update'} so earlier customers stay readable.
                    </span>
                    <BusyButton type="button" className="btn btn-ghost btn-sm" busy={retiring === v.version} busyLabel="Stopping…" onClick={() => void retire(v.version)}>
                      Stop using it now
                    </BusyButton>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <details className="card card-pad tech">
        <summary>Technical details (for OX support)</summary>
        <dl className="facts">
          <dt>Inbox security code</dt>
          <dd className="mono small" data-testid="key-fingerprint">
            {leadFp}
          </dd>
          <dt>Receipt security code</dt>
          <dd className="mono small">{receiptFp}</dd>
          <dt>Key version</dt>
          <dd>{p.keyVersion}</dd>
          <dt>Key created</dt>
          <dd>{p.keyCreatedAt ? fmtDate(p.keyCreatedAt, true) : '–'}</dd>
          <dt>Passkey unlock</dt>
          <dd>{a?.accessKey ? `${a.accessKey.wraps.length} passkey${a.accessKey.wraps.length === 1 ? '' : 's'} · ${a.status}` : 'Not set up'}</dd>
        </dl>
      </details>

      {dialog === 'restore' ? <RestoreDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'replace' ? <ReplaceKeyDialog partner={p} onClose={() => setDialog(null)} /> : null}
      {reauthFor !== null ? (
        <ReauthDialog
          why="Stopping an older key can’t be undone, so sign in again first."
          onClose={() => setReauthFor(null)}
          onDone={async () => {
            const v = reauthFor;
            setReauthFor(null);
            await retire(v);
          }}
        />
      ) : null}
    </div>
  );
}

const RESTORE_PROBLEM: Record<string, string> = {
  NOT_JSON: 'This file isn’t a backup file. Choose the file you saved when setting up the portal.',
  NOT_A_RECOVERY_FILE: 'This file isn’t a backup file. Choose the file you saved when setting up the portal.',
  INVALID_PARTNER: 'This backup file is damaged.',
  INVALID_KEYS: 'This backup file is damaged.',
  INVALID_WRAPPING: 'This backup file is damaged.',
  WRONG_PARTNER: 'This backup file belongs to another business.',
};

/** Restore from the backup file (contract §9): open it here, prove it to the API, then use it. */
export function RestoreDialog({ onClose }: { onClose: () => void }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const p = data.partner!;
  const [kit, setKit] = useState<RecoveryKit | null>(null);
  const [fileName, setFileName] = useState('');
  const [pass, setPass] = useState('');
  const [errors, setErrors] = useState<{ file?: string; pass?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [reauth, setReauth] = useState(false);
  const opened = useRef<PartnerKeys | null>(null);

  const readFile = async (f: File | undefined) => {
    setErrors({});
    setKit(null);
    if (!f) return;
    setFileName(f.name);
    const r = parseRecoveryFile(await f.text(), p.id);
    if (!r.ok) setErrors({ file: RESTORE_PROBLEM[r.problem] ?? 'This isn’t a valid backup file.' });
    else setKit(r.kit);
  };

  const finish = async (replaceCurrent: boolean) => {
    const keys = opened.current;
    if (!keys || !kit) return;
    const challenge = await api<RestoreChallenge>('POST', '/api/partner/keys/restore/challenge', { leadKey: kit.leadKey });
    const proof = await restoreProof(challenge, keys);
    if (!proof) throw new Error('The backup file couldn’t be confirmed.');
    const r = await api<{ restored: string; keyVersion: number; partner: Partner }>('POST', '/api/partner/keys/restore', { challengeId: challenge.challengeId, kit, ...proof, ...(replaceCurrent ? { replaceCurrent: true } : {}) });
    data.setPartner(r.partner);
    vault.adopt({ ...keys, version: r.keyVersion });
    opened.current = null;
    onClose();
    toast(r.restored === 'SAME_KEYS' ? 'Backup checked: it matches the key in use. Your inbox is unlocked.' : 'Backup restored. Your inbox is unlocked, and team access is renewed automatically.', 'key', 8000);
  };

  const submit = async (replaceCurrent = false) => {
    if (busy) return;
    if (!kit) {
      setErrors({ file: errors.file ?? 'Choose your backup file.' });
      document.getElementById('rs-file')?.focus();
      return;
    }
    if (!pass && !opened.current) {
      setErrors({ pass: 'Enter the backup password.' });
      document.getElementById('rs-pass')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!opened.current) {
        const keys = await unlockKeyring(p.id, kitAsWrapped(kit), pass);
        if (!keys) {
          setErrors({ pass: 'That password doesn’t open this backup file.' });
          setBusy(false);
          document.getElementById('rs-pass')?.focus();
          return;
        }
        opened.current = keys;
        setPass('');
      }
      await finish(replaceCurrent);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'REAUTHENTICATE') setReauth(true);
      else if (e instanceof ApiError && e.code === 'KEYS_DIFFER') setConfirmReplace(true);
      else setError(errorMessage(e));
      setBusy(false);
    }
  };

  if (reauth)
    return (
      <ReauthDialog
        why="Restoring a backup changes how your inbox opens, so sign in again first."
        onClose={onClose}
        onDone={async () => {
          setReauth(false);
          setBusy(true);
          try {
            await finish(confirmReplace);
          } catch (e) {
            if (e instanceof ApiError && e.code === 'KEYS_DIFFER') setConfirmReplace(true);
            else setError(errorMessage(e));
            setBusy(false);
          }
        }}
      />
    );

  return (
    <Modal
      title="Restore from backup file"
      subtitle="Use the file you saved when setting up the portal, and its backup password."
      onClose={onClose}
      onSubmit={() => void submit(confirmReplace)}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className={confirmReplace ? 'btn btn-danger' : 'btn btn-primary'} busy={busy} busyLabel="Restoring…">
            {confirmReplace ? 'Use this backup instead' : 'Restore'}
          </BusyButton>
        </>
      }
    >
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      {confirmReplace ? (
        <Note icon="alert" alert role="alert">
          <strong>This backup is for a different inbox key than the one in use.</strong> If you use it, customers’ phones switch to it with the next OX update. Customers who wrote to the current key stay readable for 30 days after that.
        </Note>
      ) : null}
      <div className="field">
        <label htmlFor="rs-file">Backup file</label>
        <input id="rs-file" type="file" accept=".json,application/json" className="input" onChange={(e) => void readFile(e.target.files?.[0])} aria-invalid={errors.file ? 'true' : 'false'} aria-describedby="err-rs-file" />
        {kit ? (
          <span className="hint">
            <Icon name="check" size="sm" /> {fileName}: backup for {p.displayName}, made {fmtDayWords(Date.parse(kit.createdAt))}.
          </span>
        ) : null}
        <FieldError id="err-rs-file" message={errors.file} />
      </div>
      {!opened.current ? (
        <div className="field">
          <label htmlFor="rs-pass">Backup password</label>
          <input id="rs-pass" type="password" className="input" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} aria-invalid={errors.pass ? 'true' : 'false'} aria-describedby="err-rs-pass" />
          <FieldError id="err-rs-pass" message={errors.pass} />
        </div>
      ) : null}
      <Note icon="shield">The file is opened in this browser only. The portal checks that you really have it without ever seeing the inbox key.</Note>
    </Modal>
  );
}

/** Replace inbox key (contract §4): new keys, the old ones kept for the overlap, everyone's access renewed. */
function ReplaceKeyDialog({ partner, onClose }: { partner: Partner; onClose: () => void }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ pass?: string; confirm?: string; kit?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<WrappedKeysResponse | null>(null);
  const [saved, setSaved] = useState(false);
  const [ticked, setTicked] = useState(false);

  const replace = async () => {
    const er: typeof errors = {};
    if (pass.length < MIN_PASSPHRASE) er.pass = `Use at least ${MIN_PASSPHRASE} characters.`;
    else if (confirm !== pass) er.confirm = 'The passwords don’t match.';
    setErrors(er);
    if (er.pass || er.confirm) return document.getElementById(er.pass ? 'rk-pass' : 'rk-confirm')?.focus();
    const old = vault.keys;
    if (!old) return setError('Unlock the inbox first.');
    setBusy(true);
    setError(null);
    try {
      const made = createPartnerKeys();
      const ring = rotateKeyring(old, made, partner.keyVersion + 1);
      const wrappedKeys = await wrapPartnerKeys(made, pass);
      const previousWrapped = await wrapPreviousKeys(ring, pass);
      const r = await api<{ partner: Partner; keyVersion: number }>('PUT', '/api/partner/keys', { leadKey: made.leadKey, receiptKey: made.receiptKey, wrappedKeys, previousWrapped });
      vault.adopt({ ...ring, version: r.keyVersion });
      data.setPartner(r.partner);
      setDone(await api<WrappedKeysResponse>('GET', '/api/partner/keys/wrapped'));
      setPass('');
      setConfirm('');
      setBusy(false);
      requestAnimationFrame(() => document.getElementById('rk-kit')?.focus());
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const finish = () => {
    if (!saved || !ticked) {
      setErrors({ kit: saved ? 'Confirm that you’ve stored the new backup file.' : 'Save the new backup file first.' });
      return document.getElementById(saved ? 'rk-tick' : 'rk-kit')?.focus();
    }
    onClose();
    toast('New inbox key in place. Customers’ phones start using it after OX approval and the next OX update; team access was renewed.', 'key', 8000);
  };

  return (
    <Modal
      title={done ? 'Save your new backup file' : 'Replace your inbox key?'}
      onClose={done ? finish : onClose}
      onSubmit={() => void (done ? finish() : replace())}
      busy={busy}
      footer={
        done ? (
          <button type="submit" className="btn btn-primary">
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <BusyButton type="submit" className="btn btn-primary" busy={busy} busyLabel="Replacing…">
              Replace inbox key
            </BusyButton>
          </>
        )
      }
    >
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      {!done ? (
        <>
          <p>A new key is made in this browser, and OX is told about it. Until customers’ phones get the next OX update, they keep using the current key.</p>
          <Note icon="info">
            <strong>Nothing becomes unreadable straight away.</strong> The current key is kept for 30 days after the update that delivers the new one, so customers who wrote before the change can still be read. Everyone’s access is
            renewed automatically.
          </Note>
          <div className="field">
            <label htmlFor="rk-pass">Backup password for the new key</label>
            <input id="rk-pass" className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} aria-invalid={errors.pass ? 'true' : 'false'} aria-describedby="rk-pass-h err-rk-pass" />
            <span className="hint" id="rk-pass-h">
              At least {MIN_PASSPHRASE} characters. It can be the same as before unless it may be known to someone who shouldn’t have it.
            </span>
            <FieldError id="err-rk-pass" message={errors.pass} />
          </div>
          <div className="field">
            <label htmlFor="rk-confirm">Repeat the password</label>
            <input id="rk-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={errors.confirm ? 'true' : 'false'} aria-describedby="err-rk-confirm" />
            <FieldError id="err-rk-confirm" message={errors.confirm} />
          </div>
        </>
      ) : (
        <>
          <p>The new key is in place. Your old backup file no longer matches it, so save a new one now.</p>
          <button
            type="button"
            className="btn btn-secondary"
            id="rk-kit"
            onClick={() => {
              saveBackupFile(partner.id, done, Date.now());
              setSaved(true);
            }}
          >
            <Icon name="download" />
            {saved ? 'Saved. Save again' : 'Save new backup file'}
          </button>
          <label className="check">
            <input type="checkbox" id="rk-tick" checked={ticked} onChange={(e) => setTicked(e.target.checked)} aria-describedby="err-rk-kit" /> I’ve stored the new backup file somewhere safe, away from this device.
          </label>
          <FieldError id="err-rk-kit" message={errors.kit} />
        </>
      )}
    </Modal>
  );
}

// ---- Agreement and data -------------------------------------------------------------------------

function AgreementSection() {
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
          <dd>Responsible for customers’ messages (“data controller” under GDPR)</dd>
          <dt>OX</dt>
          <dd>Delivers them for you from servers in the EU (“processor”)</dd>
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
            Customers’ messages are deleted as soon as the portal receives them, or after <strong>30 days</strong>. Your offers stay available to the customer for up to 30 days.
          </p>
        </div>
        <div className="field">
          <span className="label">In this portal</span>
          <p className="small">Messages (locked) and your offers stay until you delete them or the customer asks to be forgotten. The readable text exists only while the inbox is unlocked in a browser tab.</p>
        </div>
        <div className="field">
          <span className="label">Offer codes</span>
          <p className="small">Only a scrambled copy of each code is kept, with when it was used and by whom. When a customer asks to be forgotten, the link to them is erased; the anonymous counts stay. How long these records are kept is to be confirmed by legal counsel.</p>
        </div>
        <div className="field">
          <span className="label">Deletion requests</span>
          <p className="small">Handled automatically when the setting is on; due one month after they arrive (deadline to be confirmed by legal counsel).</p>
        </div>
        <Note icon="info">A deletion request always comes first: it overrides these periods.</Note>
      </section>
    </div>
  );
}

// ---- This device --------------------------------------------------------------------------------

function DeviceSection() {
  const { theme, set } = useTheme();
  const { toast } = useFeedback();
  const [perm, setPerm] = useState(() => (notificationsSupported() ? Notification.permission : 'unsupported'));
  return (
    <div className="stack">
      <section className="card card-pad stack-sm" aria-labelledby="th-h">
        <fieldset className="stack-sm">
          <legend id="th-h" className="legend-card">
            Theme
          </legend>
          <div className="chips">
            {(['system', 'light', 'dark'] as Theme[]).map((t) => (
              <label className="chip-toggle" key={t}>
                <input type="radio" name="theme" checked={theme === t} onChange={() => set(t)} />
                <span>
                  <Icon name="check" />
                  {THEME_LABEL[t]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>
      <section className="card card-pad stack-sm" aria-labelledby="nt-h">
        <h2 id="nt-h" className="h-16">
          Notifications
        </h2>
        <p className="small muted">A notification when new customers arrive or someone asks to be forgotten, while the portal is open in this browser. It says only how many, never who or what they wrote.</p>
        {perm === 'granted' ? (
          <p className="small">
            <Icon name="check" size="sm" /> On for this device. To turn them off, use your browser’s site settings.
          </p>
        ) : perm === 'denied' ? (
          <p className="small">Blocked in this browser. To turn them on, allow notifications for this site in your browser settings.</p>
        ) : perm === 'unsupported' ? (
          <p className="small">This browser can’t show notifications.</p>
        ) : (
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                void Notification.requestPermission().then((r) => {
                  setPerm(r);
                  toast(r === 'granted' ? 'Notifications on for this device.' : 'Notifications stay off.', 'bell');
                })
              }
            >
              <Icon name="bell" />
              Turn on notifications
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
