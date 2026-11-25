import { useState } from 'react';
import { useShell } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { daysUntil, fmtDate, inDays, plural } from '../lib/format';
import { download } from '../lib/download';
import type { Deletion } from '../lib/types';
import { useData } from '../state/data';
import { useVault } from '../state/vault';
import { BusyButton, EmptyState, FieldError, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

const shortId = (id: string) => id.slice(0, 8);
const OUTCOME = { DELETED: 'Deleted', NOTHING_HELD: 'Nothing held' } as const;

/** The compliance log (FR-21..23): request IDs and dates only, never lead content or mailboxes. */
function exportLog(list: Deletion[]) {
  const iso = (ms: number | null) => (ms === null ? '' : new Date(ms).toISOString());
  const rows = [['request_id', 'received', 'due', 'status', 'completed', 'outcome'], ...list.map((d) => [d.id, iso(d.receivedAt), iso(d.dueAt), d.status, iso(d.completedAt), d.outcome ?? ''])];
  download(`deletion-log-${new Date().toISOString().slice(0, 10)}.csv`, `${rows.map((r) => r.join(',')).join('\r\n')}\r\n`, 'text/csv');
}

export function Deletions() {
  usePageTitle('Deletion requests');
  const data = useData();
  const vault = useVault();
  const { requireUnlocked } = useShell();
  const { announce, toast } = useFeedback();
  const [filter, setFilter] = useState<'open' | 'done'>('open');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const all = data.deletions;
  const open = (all ?? []).filter((d) => d.status !== 'COMPLETED').sort((a, b) => a.dueAt - b.dueAt);
  const done = (all ?? []).filter((d) => d.status === 'COMPLETED').sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
  const dueSoon = open.filter((d) => daysUntil(d.dueAt) <= 7).length;
  const list = filter === 'open' ? open : done;

  const seg = (v: 'open' | 'done', label: string) => (
    <button
      type="button"
      aria-pressed={filter === v}
      onClick={() => {
        setFilter(v);
        const n = v === 'open' ? open.length : done.length;
        announce(`${plural(n, v === 'open' ? 'open request' : 'completed request')} shown`);
      }}
    >
      {label}
    </button>
  );

  // FR-22: confirming needs the inbox unlocked, so the request is matched by its sealed digest first.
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
    <>
      <PageHead
        title="Deletion requests"
        sub="When a customer unsubscribes, you must delete everything you hold for them: without undue delay, and within one month at the latest. The portal does most of it for you."
        actions={
          <button type="button" className="btn btn-secondary" disabled={!all?.length} onClick={() => all && exportLog(all)}>
            <Icon name="download" />
            Download deletion log (CSV)
          </button>
        }
      />
      <section className="stats mb-16" aria-label="Deletion summary">
        <div className="card card-pad">
          <div className="small muted stat-label">Open</div>
          <div className="stat-num">{open.length}</div>
        </div>
        <div className="card card-pad">
          <div className="small muted stat-label">Due within 7 days</div>
          <div className={dueSoon ? 'stat-num alert' : 'stat-num'}>{dueSoon}</div>
        </div>
        <div className="card card-pad">
          <div className="small muted stat-label">Completed</div>
          <div className="stat-num">{done.length}</div>
        </div>
      </section>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Filter deletion requests">
          {seg('open', `Open (${open.length})`)}
          {seg('done', `Completed (${done.length})`)}
        </div>
      </div>
      {data.errors.deletions && !all ? (
        <LoadError message={data.errors.deletions} onRetry={() => void data.reload('deletions')} />
      ) : !all ? (
        <Loading what="deletion requests" />
      ) : (
        <section className="card" aria-label="Deletion requests">
          {list.length ? (
            <div className="table-wrap">
              <table className="table stackable">
                <caption className="sr-only">{filter === 'open' ? 'Open deletion requests' : 'Completed deletion requests'}</caption>
                <thead>
                  <tr>
                    <th scope="col">Request</th>
                    {filter === 'open' ? <th scope="col">Mailbox</th> : null}
                    <th scope="col">Received</th>
                    <th scope="col">{filter === 'open' ? 'Due' : 'Completed'}</th>
                    <th scope="col">{filter === 'open' ? 'Held for this mailbox' : 'Outcome'}</th>
                    {filter === 'open' ? (
                      <th scope="col">
                        <span className="sr-only">Action</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => {
                    if (filter === 'done')
                      return (
                        <tr key={d.id} data-testid="deletion-done">
                          <td data-label="Request" className="mono">
                            {shortId(d.id)}
                          </td>
                          <td data-label="Received">{fmtDate(d.receivedAt, true)}</td>
                          <td data-label="Completed">{d.completedAt ? fmtDate(d.completedAt, true) : ''}</td>
                          <td data-label="Outcome">
                            <span className="pill">
                              <Icon name="check" />
                              {d.outcome ? OUTCOME[d.outcome] : 'Completed'}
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
                            ? [d.heldLeads ? plural(d.heldLeads, 'lead') : '', d.heldReplies ? plural(d.heldReplies, 'offer') : ''].filter(Boolean).join(', ')
                            : 'Nothing held in the portal';
                    return (
                      <tr key={d.id} data-testid="deletion-open">
                        <td data-label="Request" className="mono">
                          {shortId(d.id)}
                        </td>
                        <td data-label="Mailbox" className="mono">
                          {d.mailbox}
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
                              id={`cd-${d.id}`}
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
              level="h2"
              title={filter === 'open' ? 'No open requests' : 'No completed requests yet'}
              text={filter === 'open' ? 'When a customer unsubscribes, their request appears here with its deadline.' : 'Completed deletions are listed here with dates only, never with what the lead said.'}
            />
          )}
        </section>
      )}
      <div className="mt-16">
        <Note icon="info">
          <strong>What “Confirm deleted” does.</strong> It deletes the customer’s lead and every offer you sent them, withdraws offers they haven’t collected yet, and clears them from this browser. The deletion log keeps only
          the request number and dates, as proof that you acted. Due dates are one month after the request arrives; this deadline is still to be confirmed by legal counsel.
        </Note>
      </div>
      {confirming ? <ConfirmDeletion id={confirming} onClose={() => setConfirming(null)} /> : null}
    </>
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
      <Modal title="Can’t confirm this request yet" onClose={onClose} footer={<button type="button" className="btn btn-primary" onClick={onClose}>Close</button>}>
        <p>{d?.status === 'REJECTED' ? 'This request couldn’t be opened safely with your inbox key, so the portal can’t tell which lead it is about. Contact OX support.' : 'The portal hasn’t checked this request yet. Unlock the inbox and try again.'}</p>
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
      await data.reload('deletions', 'leads', 'replies', 'overview');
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
      subtitle={
        <>
          Request <span className="mono">{shortId(d.id)}</span> for anonymous mailbox <span className="mono">{d.mailbox}</span>
        </>
      }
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
      <div className="stack-sm">
        <p className="legend" id="dl-auto">
          The portal does this for you
        </p>
        <ul className="stack-sm plain-list" aria-labelledby="dl-auto">
          <li className="check done">
            <Icon name="check" size="sm" />
            <span>{d.heldLeads ? `Delete ${plural(d.heldLeads, 'lead')} for this mailbox from the portal.` : 'Record that the portal holds no lead for this request.'}</span>
          </li>
          <li className="check done">
            <Icon name="check" size="sm" />
            <span>{d.heldReplies ? `Delete ${plural(d.heldReplies, 'offer')} you sent to this mailbox, and withdraw any the customer hasn’t collected.` : 'Withdraw any offer the customer hasn’t collected.'}</span>
          </li>
          <li className="check done">
            <Icon name="check" size="sm" />
            <span>Clear it from this browser. Other team members’ browsers clear it the next time they open the portal.</span>
          </li>
          <li className="check done">
            <Icon name="check" size="sm" />
            <span>Keep only the request number and dates in the deletion log.</span>
          </li>
        </ul>
      </div>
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
