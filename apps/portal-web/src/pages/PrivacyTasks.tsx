import { useCallback, useEffect, useState } from 'react';
import { useShell } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { download } from '../lib/download';
import { customerLabel, daysUntil, fmtDate, fmtWhen, inDays, plural } from '../lib/format';
import { can, type ComplianceEntry, type Deletion, type Partner } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, EmptyState, FieldError, LoadError, Loading, Note, SyncStatus } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

const shortId = (id: string | null) => (id ?? '').slice(0, 8);

export const ACTION_TEXT: Record<string, string> = {
  RECEIPT_CONFIRMED: 'Receipt confirmed to a customer',
  DELETION_COMPLETED: 'Customer’s details deleted',
  DELETION_REJECTED: 'Deletion request couldn’t be opened',
  AUTO_RECEIPTS_ON: 'Automatic receipts switched on',
  AUTO_RECEIPTS_OFF: 'Automatic receipts switched off',
  AUTO_DELETIONS_ON: 'Automatic deletions switched on',
  AUTO_DELETIONS_OFF: 'Automatic deletions switched off',
  ACCESS_KEY_SET: 'Passkey unlock set up',
  ACCESS_KEY_REPLACED: 'Passkey unlock renewed',
  ACCESS_KEY_REMOVED: 'Passkey unlock removed',
  GRANT_ISSUED: 'Access given',
  GRANT_REVOKED: 'Access removed',
  KEYS_CREATED: 'Inbox key created',
  KEYS_REWRAPPED: 'Backup password changed',
  KEYS_REPLACED: 'Inbox key replaced',
  KEYS_RESTORED: 'Restored from backup file',
  KEY_VERSION_RETIRED: 'Older inbox key retired',
};

const who = (e: ComplianceEntry) => (e.actor === 'automatic' ? `Automatically${e.userName ? ` (in ${e.userName}’s browser)` : ''}` : e.actor === 'system' ? 'The portal' : (e.userName ?? 'A team member'));

/** Privacy tasks (redesign item 6): automatic handling on by default, requests, and the privacy log. */
export function PrivacyTasks() {
  return (
    <div className="stack">
      <SyncStatus />
      <AutomaticSwitches />
      <DeletionRequests />
      <PrivacyLog />
    </div>
  );
}

function AutomaticSwitches() {
  const data = useData();
  const user = useUser();
  const { toast } = useFeedback();
  const p = data.partner!;
  const owner = can.manage(user.role);
  const [saving, setSaving] = useState<string | null>(null);
  const toggle = async (key: 'autoConfirmReceipts' | 'autoApplyDeletions') => {
    setSaving(key);
    try {
      const r = await api<{ partner: Partner }>('PATCH', '/api/partner/settings', { [key]: !p[key] });
      data.setPartner(r.partner);
      toast(
        key === 'autoConfirmReceipts'
          ? r.partner.autoConfirmReceipts
            ? 'Receipts are confirmed automatically.'
            : 'Receipts now need a tap in each conversation.'
          : r.partner.autoApplyDeletions
            ? 'Deletion requests are handled automatically.'
            : 'Deletion requests now need a person to confirm them.',
        key === 'autoConfirmReceipts' ? 'receipt' : 'trash',
      );
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSaving(null);
    }
  };
  const row = (key: 'autoConfirmReceipts' | 'autoApplyDeletions', label: string, desc: string) => (
    <div className="row-between settings-switch">
      <div className="grow">
        <div className="fw-600" id={`${key}-l`}>
          {label}
        </div>
        <div className="small muted" id={`${key}-d`}>
          {desc}
          {owner ? '' : ' Only an Owner can change this.'}
        </div>
      </div>
      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={p[key]}
        aria-labelledby={`${key}-l`}
        aria-describedby={`${key}-d`}
        disabled={!owner}
        aria-busy={saving === key || undefined}
        onClick={() => {
          if (!saving) void toggle(key);
        }}
      />
    </div>
  );
  return (
    <section className="card card-pad stack-sm" aria-labelledby="auto-h">
      <h2 id="auto-h">Done for you</h2>
      <p className="small muted">Whenever anyone on your team has the inbox unlocked, the portal takes care of these. Every action is recorded in the privacy log below.</p>
      {row('autoConfirmReceipts', 'Confirm receipt automatically', 'The customer’s app shows “Received by your business” as soon as their message reaches you.')}
      {row('autoApplyDeletions', 'Handle deletion requests automatically', 'When a customer asks to be forgotten, their messages and your offers to them are deleted, and their open offers withdrawn.')}
      <p className="xs muted">Automatic deletion is still to be confirmed by legal counsel under Cyprus and EU law (GDPR). Remind your team to delete any copies they made outside the portal.</p>
    </section>
  );
}

function DeletionRequests() {
  const data = useData();
  const vault = useVault();
  const { requireUnlocked } = useShell();
  const { toast } = useFeedback();
  const [show, setShow] = useState<'open' | 'done'>('open');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const all = data.deletions;
  const open = (all ?? []).filter((d) => d.status !== 'COMPLETED').sort((a, b) => a.dueAt - b.dueAt);
  const done = (all ?? []).filter((d) => d.status === 'COMPLETED').sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
  const auto = data.partner?.autoApplyDeletions;
  const list = show === 'open' ? open : done;

  const startConfirm = (d: Deletion) =>
    requireUnlocked(async () => {
      if (d.status === 'SEALED') {
        setPreparing(d.id);
        try {
          await vault.openSealedDeletions();
        } catch (e) {
          toast(errorMessage(e), 'alert');
          return;
        } finally {
          setPreparing(null);
        }
      }
      setConfirming(d.id);
    });

  return (
    <section className="card" aria-labelledby="dr-h">
      <div className="card-head">
        <h2 id="dr-h">Deletion requests</h2>
      </div>
      <div className="card-pad stack-sm">
        <p className="small muted">
          When a customer unsubscribes, everything you hold for them must be deleted without undue delay, within one month at the latest.{' '}
          {auto ? 'This happens automatically the next time anyone unlocks the inbox.' : 'Automatic handling is off, so confirm each request below.'}
        </p>
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={show === 'open'} onClick={() => setShow('open')}>
            Open ({open.length})
          </button>
          <button type="button" aria-pressed={show === 'done'} onClick={() => setShow('done')}>
            Completed ({done.length})
          </button>
        </div>
      </div>
      {data.errors.deletions && !all ? (
        <LoadError message={data.errors.deletions} onRetry={() => void data.reload('deletions')} />
      ) : !all ? (
        <Loading what="deletion requests" />
      ) : list.length ? (
        <div className="table-wrap">
          <table className="table stackable">
            <caption className="sr-only">{show === 'open' ? 'Open deletion requests' : 'Completed deletion requests'}</caption>
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Received</th>
                <th scope="col">{show === 'open' ? 'Due' : 'Completed'}</th>
                <th scope="col">{show === 'open' ? 'Held for them' : 'How'}</th>
                {show === 'open' ? (
                  <th scope="col">
                    <span className="sr-only">Action</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.map((d) => {
                if (show === 'done')
                  return (
                    <tr key={d.id} data-testid="deletion-done">
                      <td data-label="Request" className="mono">
                        {shortId(d.id)}
                      </td>
                      <td data-label="Received">{fmtDate(d.receivedAt, true)}</td>
                      <td data-label="Completed">{d.completedAt ? fmtDate(d.completedAt, true) : ''}</td>
                      <td data-label="How">
                        <span className="pill">
                          <Icon name="check" />
                          {d.completedBy === 'automatic' ? 'Deleted automatically' : d.outcome === 'NOTHING_HELD' ? 'Nothing held' : 'Deleted'}
                        </span>
                      </td>
                    </tr>
                  );
                const days = daysUntil(d.dueAt);
                const held =
                  d.status === 'SEALED'
                    ? vault.unlocked
                      ? 'Checking…'
                      : 'Unlock the inbox to check'
                    : d.status === 'REJECTED'
                      ? 'Couldn’t be opened safely'
                      : d.heldLeads || d.heldReplies
                        ? [d.heldLeads ? plural(d.heldLeads, 'message') : '', d.heldReplies ? plural(d.heldReplies, 'offer') : ''].filter(Boolean).join(', ')
                        : 'Nothing held in the portal';
                return (
                  <tr key={d.id} data-testid="deletion-open">
                    <td data-label="Request" className="mono">
                      {shortId(d.id)}
                    </td>
                    <td data-label="Received">{fmtDate(d.receivedAt, true)}</td>
                    <td data-label="Due">
                      <span className={days <= 7 ? 'pill pill-alert' : 'pill'}>
                        <Icon name={days <= 7 ? 'alert' : 'clock'} />
                        {fmtDate(d.dueAt)} · {inDays(days)}
                      </span>
                    </td>
                    <td data-label="Held">{held}</td>
                    <td className="actions">
                      {d.status === 'REJECTED' ? (
                        <span className="small muted">Contact OX support, quoting request {shortId(d.id)}</span>
                      ) : (
                        <BusyButton
                          type="button"
                          className="btn btn-primary btn-sm"
                          busy={preparing === d.id}
                          busyLabel="Checking…"
                          aria-label={`Confirm deleted, request ${shortId(d.id)}, due ${fmtDate(d.dueAt)}`}
                          onClick={() => startConfirm(d)}
                        >
                          Confirm deleted
                        </BusyButton>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          icon="check"
          level="h3"
          title={show === 'open' ? 'No open requests' : 'No completed requests yet'}
          text={show === 'open' ? 'When a customer asks to be forgotten, it appears here with its deadline.' : 'Completed requests are listed with dates only, never with what the customer wrote.'}
        />
      )}
      {confirming ? <ConfirmDeletion id={confirming} onClose={() => setConfirming(null)} /> : null}
    </section>
  );
}

function ConfirmDeletion({ id, onClose }: { id: string; onClose: () => void }) {
  const data = useData();
  const { toast } = useFeedback();
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tickError, setTickError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = data.deletions?.find((x) => x.id === id);

  if (!d || d.status !== 'OPEN') {
    return (
      <Modal
        title="Can’t confirm this request yet"
        onClose={onClose}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        }
      >
        <p>{d?.status === 'REJECTED' ? 'This request couldn’t be opened safely, so the portal can’t tell which customer it is about. Contact OX support.' : 'The portal hasn’t checked this request yet. Unlock the inbox and try again.'}</p>
      </Modal>
    );
  }

  const submit = async () => {
    if (!ticked) {
      setTickError('Confirm that copies outside the portal are deleted.');
      document.getElementById('dl-copies')?.focus();
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ withdrawnReplies: number }>('POST', `/api/deletions/${d.id}/complete`, { copiesRemoved: true });
      await data.reload('deletions', 'leads', 'replies', 'overview', 'stats');
      onClose();
      toast(`Deletion confirmed${r.withdrawnReplies ? `, and ${plural(r.withdrawnReplies, 'offer')} withdrawn` : ''}. The log keeps only the request number and dates.`, 'check');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Confirm deletion"
      subtitle={`Request ${shortId(d.id)}${d.mailbox ? ` for ${customerLabel(d.mailbox)}` : ''}`}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-danger" id="dl-go" busy={busy} busyLabel="Deleting…">
            <Icon name="trash" size="sm" />
            Delete and confirm
          </BusyButton>
        </>
      }
    >
      <p className="small muted">
        Due {fmtDate(d.dueAt, true)} ({inDays(daysUntil(d.dueAt))}). This can’t be undone.
      </p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
      <ul className="stack-sm plain-list" aria-label="The portal does this for you">
        <li className="check done">
          <Icon name="check" size="sm" />
          <span>{d.heldLeads ? `Delete ${plural(d.heldLeads, 'message')} from this customer.` : 'Record that the portal holds no message from them.'}</span>
        </li>
        <li className="check done">
          <Icon name="check" size="sm" />
          <span>{d.heldReplies ? `Delete ${plural(d.heldReplies, 'offer')} you sent them, withdraw any they haven’t collected, and stop their codes working.` : 'Withdraw any offer they haven’t collected.'}</span>
        </li>
        <li className="check done">
          <Icon name="check" size="sm" />
          <span>Clear it from this browser; other team members’ browsers clear it the next time they open the portal.</span>
        </li>
      </ul>
      <fieldset className="stack-sm">
        <legend className="legend legend-gap">You confirm</legend>
        <label className="check">
          <input
            type="checkbox"
            id="dl-copies"
            checked={ticked}
            onChange={(e) => {
              setTicked(e.target.checked);
              if (e.target.checked) setTickError(null);
            }}
            aria-invalid={tickError ? 'true' : 'false'}
            aria-describedby="err-copies"
          />{' '}
          I’ve deleted any copies outside the portal, such as notes, printouts or screenshots, or there are none.
        </label>
        <FieldError id="err-copies" message={tickError} />
      </fieldset>
    </Modal>
  );
}

function PrivacyLog() {
  const data = useData();
  const [entries, setEntries] = useState<ComplianceEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setEntries((await api<{ entries: ComplianceEntry[] }>('GET', '/api/compliance/log?limit=100')).entries);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, data.deletions, data.partner]);

  const exportCsv = () => {
    if (!entries) return;
    const iso = (ms: number) => new Date(ms).toISOString();
    const rows = [['time', 'action', 'by', 'reference'], ...entries.map((e) => [iso(e.at), e.action, e.actor === 'user' ? (e.userName ?? '') : e.actor, e.subject ?? ''])];
    download(`privacy-log-${new Date().toISOString().slice(0, 10)}.csv`, `${rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`, 'text/csv');
  };

  return (
    <section className="card" aria-labelledby="log-h">
      <div className="card-head">
        <h2 id="log-h">Privacy log</h2>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!entries?.length} onClick={exportCsv}>
          <Icon name="download" size="sm" />
          Download (CSV)
        </button>
      </div>
      <p className="small muted card-pad pt-0">Proof of what was done and when: dates, actions and reference numbers only, never what customers wrote.</p>
      {error && !entries ? (
        <LoadError message={error} onRetry={() => void load()} />
      ) : !entries ? (
        <Loading what="the privacy log" />
      ) : entries.length ? (
        <ul className="list" data-testid="privacy-log">
          {entries.slice(0, 30).map((e) => (
            <li key={e.id} className="list-row log-row">
              <span className="grow">
                <span className="fw-600 block">{ACTION_TEXT[e.action] ?? e.action}</span>
                <span className="xs muted">
                  {who(e)} · {fmtWhen(e.at)}
                  {e.subject ? ` · ref. ${shortId(e.subject)}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon="file" level="h3" title="Nothing recorded yet" text="Receipts, deletions, access changes and setting changes appear here." />
      )}
    </section>
  );
}
