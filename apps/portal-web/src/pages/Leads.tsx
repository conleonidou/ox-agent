import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useMatch, useNavigate } from 'react-router';
import { sealReply } from '@ox-portal/portal-core';
import { checkOffer, MAX_REPLY_BODY, MAX_REPLY_TITLE, wireInstant, type LeadPayload } from '@ox-portal/shared';
import { useShell } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { DAY, fmtDate, fmtWhen, inDays, daysUntil, instant, plural, ymd } from '../lib/format';
import { can, type Deletion, type Lead, type RejectReason } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault, type Opened } from '../state/vault';
import { BusyButton, EmptyState, FieldError, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';
import { REPLY_STATE } from './Replies';

/** Why a lead was rejected (FR-7), in plain words. Rejected leads are never shown, even in part. */
export const REJECT_TEXT: Record<RejectReason, { short: string; long: string }> = {
  CANNOT_OPEN: { short: 'Couldn’t be opened', long: 'Your inbox key couldn’t open it. It may have been locked for an older inbox key, or damaged on the way.' },
  NOT_CANONICAL: { short: 'Failed a safety check', long: 'It opened, but it isn’t exactly what the OX app sends, so it may have been altered and can’t be trusted.' },
  INVALID_PAYLOAD: { short: 'Incomplete', long: 'It opened, but some required information is missing or invalid.' },
  WRONG_PARTNER: { short: 'Meant for another business', long: 'It is addressed to a different business, so it isn’t meant for you.' },
  UNKNOWN_CAMPAIGN: { short: 'Unknown campaign', long: 'It names a campaign that isn’t one of yours, or that was never sent to OX for approval.' },
  MAILBOX_MISMATCH: { short: 'Failed a safety check', long: 'The reply address inside it doesn’t match the one it was delivered from, so it can’t be trusted.' },
  DUPLICATE: { short: 'Duplicate', long: 'You already have a lead with exactly the same content, so this copy was set aside.' },
};

/** The open deletion request for a mailbox, if this role can see deletion requests. */
export function openDeletionFor(deletions: Deletion[] | null, mailbox: string): Deletion | undefined {
  return deletions?.find((d) => d.mailbox === mailbox && d.status !== 'COMPLETED');
}

const isNew = (l: Lead) => l.status !== 'REJECTED' && !l.receiptSignedAt;

export function LeadRow({ lead, opened, unlocked, deletion, current }: { lead: Lead; opened: Opened | undefined; unlocked: boolean; deletion?: Deletion; current?: boolean }) {
  const fresh = isNew(lead);
  let summary;
  if (lead.status === 'REJECTED') summary = <span className="muted">Not shown: {REJECT_TEXT[lead.rejectReason ?? 'CANNOT_OPEN'].short.toLowerCase()}.</span>;
  else if (!unlocked)
    summary = (
      <>
        <span className="sealed-text" aria-hidden="true">
          ●●●●●●●●●●●●●●
        </span>
        <span className="sr-only">Locked. Unlock the inbox to read</span>
      </>
    );
  else if (!opened) summary = <span className="muted">Opening…</span>;
  else if (!opened.ok) summary = <span className="muted">Can’t be opened with your current inbox key.</span>;
  else summary = opened.lead.summary;
  return (
    <li>
      <Link className="list-row" to={`/leads/${lead.id}`} aria-current={current ? 'true' : undefined}>
        <span className={fresh ? 'avatar-seal new' : 'avatar-seal'}>
          <Icon name={unlocked ? 'mail' : 'lock'} size="sm" />
        </span>
        <span className="grow stack-sm gap-4">
          <span className="row-between gap-8">
            <span className="mono small fw-650">{lead.mailbox}</span>
            <span className="xs muted">{fmtWhen(lead.fetchedAt)}</span>
          </span>
          <span className={fresh ? 'lead-summary new' : 'lead-summary'}>{summary}</span>
          <span className="meta">
            {lead.status === 'REJECTED' ? (
              <span className="pill pill-alert">
                <Icon name="alert" />
                Rejected
              </span>
            ) : fresh ? (
              <span className="pill pill-strong">
                <span className="sr-only">Status: </span>New · confirm receipt
              </span>
            ) : (
              <span className="pill">
                <Icon name="check" />
                Receipt confirmed
              </span>
            )}
            {unlocked && opened?.ok ? <CampaignTag id={opened.lead.campaignId} /> : null}
            {deletion ? (
              <span className="pill pill-alert">
                <Icon name="trash" />
                Deletion requested
              </span>
            ) : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

function CampaignTag({ id }: { id: string | null }) {
  return id ? (
    <span className="tag mono" title={`Campaign ${id}`}>
      {id}
    </span>
  ) : (
    <span className="tag">No campaign</span>
  );
}

type StatusFilter = 'all' | 'new' | 'ack' | 'rejected';

export function Leads() {
  usePageTitle('Leads');
  const data = useData();
  const vault = useVault();
  const user = useUser();
  const { requireUnlocked } = useShell();
  const { toast, announce } = useFeedback();
  const location = useLocation();
  const match = useMatch('/leads/:id');
  const id = match?.params.id;
  const [status, setStatus] = useState<StatusFilter>('all');
  const [campaign, setCampaign] = useState<string>((location.state as { campaign?: string } | null)?.campaign ?? 'all');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [fetching, setFetching] = useState(false);
  const [signingAll, setSigningAll] = useState(false);
  const leads = data.leads;

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const counts = useMemo(() => {
    const list = leads ?? [];
    return { all: list.length, new: list.filter(isNew).length, rejected: list.filter((l) => l.status === 'REJECTED').length };
  }, [leads]);

  const filtered = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    return (leads ?? []).filter((l) => {
      if (status === 'new' && !isNew(l)) return false;
      if (status === 'ack' && !l.receiptSignedAt) return false;
      if (status === 'rejected' && l.status !== 'REJECTED') return false;
      const o = vault.opened.get(l.id);
      // FR-10: sealed fields can't be filtered while locked.
      if (vault.unlocked && campaign !== 'all') {
        if (!o?.ok) return false;
        if (campaign === 'none' ? o.lead.campaignId !== null : o.lead.campaignId !== campaign) return false;
      }
      if (q && !l.mailbox.toLowerCase().includes(q) && !(vault.unlocked && o?.ok && o.lead.summary.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [leads, status, campaign, debounced, vault.opened, vault.unlocked]);

  // Announce the result count when filters change (not on first render).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    announce(`${plural(filtered.length, 'lead')} shown`);
  }, [status, campaign, debounced]);

  const campaignOptions = useMemo(() => {
    const ids = new Set(vault.campaignIds);
    for (const o of vault.opened.values()) if (o.ok && o.lead.campaignId) ids.add(o.lead.campaignId);
    return [...ids].sort();
  }, [vault.campaignIds, vault.opened]);

  const signable = (leads ?? []).filter((l) => l.status === 'OPEN' && !l.receiptSignedAt && vault.opened.get(l.id)?.ok);

  const fetchRelay = () =>
    requireUnlocked(async () => {
      setFetching(true);
      try {
        const r = await data.fetchRelay();
        const parts = [r.leads ? plural(r.leads, 'lead') : '', r.deletions ? plural(r.deletions, 'deletion request') : ''].filter(Boolean);
        toast(parts.length ? `Received ${parts.join(' and ')}.` : 'Nothing new. You’re up to date.', 'download');
      } catch (e) {
        toast(errorMessage(e), 'alert');
      } finally {
        setFetching(false);
      }
    });

  const signAll = async () => {
    setSigningAll(true);
    let n = 0;
    try {
      for (const l of signable) {
        await vault.sign(l);
        n++;
      }
      toast(`Receipt confirmed for ${plural(n, 'lead')}. Customers now see “Received”.`, 'receipt');
    } catch (e) {
      toast(`Receipt confirmed for ${plural(n, 'lead')}, then something went wrong: ${errorMessage(e)}`, 'alert');
    } finally {
      setSigningAll(false);
    }
  };

  const seg = (v: StatusFilter, label: string) => (
    <button type="button" aria-pressed={status === v} onClick={() => setStatus(v)}>
      {label}
    </button>
  );
  const selected = id ? leads?.find((l) => l.id === id) : undefined;

  return (
    <>
      <PageHead
        title="Leads"
        sub="Short messages that customers wrote or approved in the OX app and chose to send you. Each comes from an anonymous mailbox that only lets you reply, never from a name."
        actions={
          <>
            {vault.unlocked && signable.length ? (
              <BusyButton type="button" className="btn btn-secondary" busy={signingAll} busyLabel="Confirming…" onClick={() => void signAll()}>
                <Icon name="receipt" />
                Confirm all receipts ({signable.length})
              </BusyButton>
            ) : null}
            <BusyButton type="button" className="btn btn-primary" busy={fetching} busyLabel="Checking…" onClick={fetchRelay}>
              <Icon name="download" />
              {vault.unlocked ? 'Check for new leads' : 'Unlock and check'}
            </BusyButton>
          </>
        }
      />
      <div className={id ? 'toolbar list-only' : 'toolbar'} role="group" aria-label="Filter leads">
        <div className="seg" role="group" aria-label="Status">
          {seg('all', 'All')}
          {seg('new', counts.new ? `New (${counts.new})` : 'New')}
          {seg('ack', 'Receipt confirmed')}
          {counts.rejected ? seg('rejected', `Not shown (${counts.rejected})`) : null}
        </div>
        <label className="sr-only" htmlFor="leadCampaign">
          Campaign{vault.unlocked ? '' : ' (unlock to filter by campaign)'}
        </label>
        <select
          id="leadCampaign"
          className="select select-sm w-auto"
          value={vault.unlocked ? campaign : 'all'}
          disabled={!vault.unlocked}
          title={vault.unlocked ? undefined : 'The campaign is locked inside each lead. Unlock the inbox to filter by campaign.'}
          onChange={(e) => setCampaign(e.target.value)}
        >
          <option value="all">{vault.unlocked ? 'All campaigns' : 'Campaigns (unlock to filter)'}</option>
          {vault.unlocked ? (
            <>
              <option value="none">No campaign</option>
              {campaignOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </>
          ) : null}
        </select>
        <div className="search">
          <Icon name="search" />
          <label className="sr-only" htmlFor="leadSearch">
            {vault.unlocked ? 'Search by lead text or anonymous mailbox' : 'Search by anonymous mailbox'}
          </label>
          <input id="leadSearch" className="input" type="search" placeholder={vault.unlocked ? 'Search leads or mailbox' : 'Search mailbox'} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      <div className={id ? 'split has-detail' : 'split'}>
        <section className="card list-pane" aria-label="Lead list">
          <div id="leadList">
            {data.errors.leads && !leads ? (
              <LoadError message={data.errors.leads} onRetry={() => void data.reload('leads')} />
            ) : !leads ? (
              <Loading what="leads" />
            ) : filtered.length ? (
              <ul className="list">
                {filtered.map((l) => (
                  <LeadRow key={l.id} lead={l} opened={vault.opened.get(l.id)} unlocked={vault.unlocked} deletion={openDeletionFor(data.deletions, l.mailbox)} current={l.id === id} />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon="inbox"
                level="h2"
                title={leads.length ? 'No leads match these filters' : 'No leads yet'}
                text={leads.length ? 'Try another status or campaign, or clear the search.' : 'Leads appear here when customers who subscribed to you choose to send one. Select “Check for new leads” to look for new ones.'}
                action={
                  leads.length ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setStatus('all');
                        setCampaign('all');
                        setQuery('');
                        document.getElementById('leadSearch')?.focus();
                      }}
                    >
                      Clear filters
                    </button>
                  ) : undefined
                }
              />
            )}
          </div>
        </section>
        <section className="detail" aria-label="Lead detail">
          {!id ? (
            <div className="card">
              <EmptyState icon="mail" level="h2" title="Select a lead" text="Open a lead to read it, confirm you received it and reply with an offer." />
            </div>
          ) : !leads ? null : !selected ? (
            <>
              <BackToLeads />
              <div className="card">
                <EmptyState
                  icon="trash"
                  level="h2"
                  title="This lead is no longer here"
                  text="It was deleted, either by your team or because the customer asked for it to be deleted."
                  action={
                    <Link className="btn btn-secondary btn-sm" to="/leads">
                      Back to leads
                    </Link>
                  }
                />
              </div>
            </>
          ) : (
            <LeadDetail key={selected.id} lead={selected} canDelete={can.readLeads(user.role)} />
          )}
        </section>
      </div>
    </>
  );
}

function BackToLeads() {
  return (
    <Link className="back-link detail-back" to="/leads">
      <Icon name="chev-l" size="sm" />
      All leads
    </Link>
  );
}

function LockedCard({ what }: { what: string }) {
  const { requireUnlocked } = useShell();
  return (
    <div className="card lock-card">
      <span className="em-icon">
        <Icon name="lock" size="lg" />
      </span>
      <h2 id="lead-h" tabIndex={-1}>
        Inbox locked
      </h2>
      <p className="muted max-44">{what} are locked so that only your team can read them, not OX and not the portal server. Unlock the inbox with your passphrase to read them in this browser.</p>
      <button type="button" className="btn btn-primary" onClick={() => requireUnlocked()}>
        <Icon name="key" />
        Unlock
      </button>
    </div>
  );
}

function LeadDetail({ lead, canDelete }: { lead: Lead; canDelete: boolean }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const [dialog, setDialog] = useState<'compose' | 'delete' | null>(null);
  const [signing, setSigning] = useState(false);
  const opened = vault.opened.get(lead.id);
  const deletion = openDeletionFor(data.deletions, lead.mailbox);
  const replies = (data.replies ?? []).filter((r) => r.mailbox === lead.mailbox);
  const partnerName = data.partner?.displayName ?? 'you';

  const heading = (
    <div className="stack-sm gap-2">
      <span className="xs muted">From anonymous mailbox</span>
      <h2 id="lead-h" className="mono lead-h" tabIndex={-1}>
        <span className="sr-only">Lead from anonymous mailbox </span>
        {lead.mailbox}
      </h2>
    </div>
  );
  const deleteButton = canDelete ? (
    <button type="button" className="btn btn-ghost" onClick={() => setDialog('delete')}>
      <Icon name="trash" />
      Delete
    </button>
  ) : null;
  const dialogs = dialog === 'delete' ? <DeleteLeadDialog lead={lead} onClose={() => setDialog(null)} /> : null;

  if (lead.status === 'REJECTED') {
    const reason = REJECT_TEXT[lead.rejectReason ?? 'CANNOT_OPEN'];
    return (
      <>
        <BackToLeads />
        <article className="card" aria-labelledby="lead-h">
          <div className="card-section stack">
            <div className="row-between">
              {heading}
              <span className="pill pill-alert">
                <Icon name="alert" />
                Not shown
              </span>
            </div>
            <Note icon="alert" alert role="note">
              <strong>Not shown: {reason.short.toLowerCase()}.</strong> {reason.long} To protect you and the customer, nothing from it is shown, and you can’t confirm or reply to it. You can safely delete it.
            </Note>
            <dl className="facts">
              <dt>Sent</dt>
              <dd>{fmtWhen(instant(lead.sentAt))}</dd>
              <dt>Received</dt>
              <dd>{fmtWhen(lead.fetchedAt)}</dd>
              <dt>Reference for OX support</dt>
              <dd className="mono">{lead.rejectReason}</dd>
            </dl>
            <div className="row">{deleteButton}</div>
          </div>
        </article>
        {dialogs}
      </>
    );
  }
  if (!vault.unlocked) {
    return (
      <>
        <BackToLeads />
        <LockedCard what="Leads" />
      </>
    );
  }
  if (!opened || !opened.ok) {
    return (
      <>
        <BackToLeads />
        <article className="card" aria-labelledby="lead-h">
          <div className="card-section stack">
            {heading}
            {opened ? (
              <Note icon="alert" alert role="note">
                <strong>This lead can’t be opened with your current inbox key.</strong> It was opened before, so it was probably locked for an earlier inbox key. {REJECT_TEXT[opened.reason].long}
              </Note>
            ) : (
              <p className="muted" role="status">
                <span className="spinner" aria-hidden="true" /> Opening…
              </p>
            )}
            <div className="row">{deleteButton}</div>
          </div>
        </article>
        {dialogs}
      </>
    );
  }

  const payload = opened.lead;
  const signed = lead.receiptSignedAt !== null;
  const replyBlocked = !lead.replyable
    ? 'You can’t reply to this lead: it was sent from an older version of the OX app that doesn’t accept replies. If the customer sends a new lead from an updated app, you can reply to that one.'
    : deletion
      ? 'You can’t reply: the customer unsubscribed and asked you to delete this lead.'
      : null;

  const sign = async () => {
    setSigning(true);
    try {
      await vault.sign(lead);
      toast(`Receipt confirmed. The customer’s app now shows “Received by ${partnerName}”.`, 'receipt');
      requestAnimationFrame(() => document.getElementById('replyBtn')?.focus());
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSigning(false);
    }
  };

  const steps = [
    { done: true, title: 'Approved by the customer', sub: `In the OX app, for this exact text · ${fmtWhen(instant(payload.createdAt))}` },
    { done: true, title: 'Sent', sub: `Locked so only your team can read it · ${fmtWhen(instant(lead.sentAt))}` },
    { done: true, title: 'Received in your inbox', sub: `${fmtWhen(lead.fetchedAt)} · OX deleted its copy` },
    signed
      ? { done: true, title: 'Receipt confirmed', sub: `The customer’s app shows “Received by ${partnerName}” · ${fmtWhen(lead.receiptSignedAt!)}` }
      : { done: false, title: 'Receipt not confirmed yet', sub: 'Until you confirm, the customer’s app shows “Sent”.' },
  ];

  return (
    <>
      <BackToLeads />
      <article className="card" aria-labelledby="lead-h">
        <div className="card-section stack">
          <div className="row-between">
            {heading}
            {signed ? (
              <span className="pill">
                <Icon name="check" />
                Receipt confirmed
              </span>
            ) : (
              <span className="pill pill-strong">New · confirm receipt</span>
            )}
          </div>
          {deletion ? (
            <Note icon="alert" alert role="note">
              <strong>The customer unsubscribed and asked you to delete this lead.</strong> Due {fmtDate(deletion.dueAt)} ({inDays(daysUntil(deletion.dueAt))}). You can no longer reply. <Link to="/deletions">Go to deletion requests</Link>
            </Note>
          ) : null}
          <blockquote className="quote m-0" data-testid="lead-summary">
            {payload.summary}
          </blockquote>
          <p className="xs muted">The customer approved this exact text before sending. The OX app suggests it on their phone, without amounts, dates or visit counts, and the customer can edit it.</p>
          <div className="row">
            {!signed ? (
              <BusyButton type="button" className="btn btn-primary" id="ackBtn" busy={signing} busyLabel="Confirming…" onClick={() => void sign()}>
                <Icon name="receipt" />
                Confirm receipt
              </BusyButton>
            ) : null}
            <button
              type="button"
              className={signed ? 'btn btn-primary' : 'btn btn-secondary'}
              id="replyBtn"
              aria-disabled={replyBlocked ? 'true' : undefined}
              aria-describedby={replyBlocked ? 'reply-why' : undefined}
              onClick={() => {
                if (!replyBlocked) setDialog('compose');
              }}
            >
              <Icon name="tag" />
              Reply with an offer
            </button>
            {deleteButton}
          </div>
          {replyBlocked ? (
            <p className="hint" id="reply-why">
              {replyBlocked}
            </p>
          ) : null}
        </div>
        <div className="card-section">
          <h3 className="mb-12">Lead details</h3>
          <dl className="facts">
            <dt>Campaign</dt>
            <dd>{payload.campaignId ? <span className="mono">{payload.campaignId}</span> : 'None. The customer chose to send it without a campaign.'}</dd>
            <dt>Approved</dt>
            <dd>{fmtWhen(instant(payload.createdAt))}</dd>
            <dt>Received</dt>
            <dd>{fmtWhen(lead.fetchedAt)}</dd>
          </dl>
          <details className="tech mt-14">
            <summary>Details for OX support</summary>
            <dl className="facts">
              <dt>App version</dt>
              <dd>{lead.replyable ? 'Current (replies possible)' : 'Older (no replies)'}</dd>
              <dt>Business ID</dt>
              <dd className="mono">{payload.partnerId}</dd>
              <dt>Reference</dt>
              <dd className="mono xs">{lead.digest}</dd>
            </dl>
          </details>
        </div>
        <div className="card-section">
          <h3 className="mb-12">Delivery</h3>
          <ol className="timeline">
            {steps.map((s) => (
              <li key={s.title}>
                <span className={s.done ? 'tl-dot' : 'tl-dot todo'}>
                  <Icon name={s.done ? 'check' : 'clock'} />
                </span>
                <div>
                  <div className="tl-title">{s.title}</div>
                  <div className="tl-sub">{s.sub}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="card-section">
          <h3 className="mb-8">Your offers to this mailbox</h3>
          {replies.length ? (
            <ul className="list">
              {replies.map((r) => {
                const st = REPLY_STATE[r.state];
                return (
                  <li key={r.replyId} className="row-between list-li">
                    <span className="small fw-600">{r.title}</span>
                    <span className={st.cls}>
                      <Icon name={st.icon} />
                      {st.short}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="small muted">None yet.</p>
          )}
        </div>
        <div className="card-section">
          <Note icon="eye-off">
            <strong>Never in a lead:</strong> name, phone, email, amounts, visit dates or counts, purchases or location. Each anonymous mailbox belongs to one customer’s subscription to you only, so nobody can link it to other
            businesses. A lead that names a campaign tells you only that the customer met that campaign’s rule.
          </Note>
        </div>
      </article>
      {dialog === 'compose' ? <ComposeOffer lead={lead} payload={payload} onClose={() => setDialog(null)} /> : null}
      {dialogs}
    </>
  );
}

function DeleteLeadDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const data = useData();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api('DELETE', `/api/leads/${lead.id}`);
      onClose();
      navigate('/leads');
      await data.reload('leads', 'overview');
      toast('Lead deleted.', 'trash');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Delete this lead?"
      subtitle={<span className="mono">{lead.mailbox}</span>}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-danger" busy={busy} busyLabel="Deleting…">
            Delete lead
          </BusyButton>
        </>
      }
    >
      <p>It’s removed from the portal for your whole team. Offers you already sent stay available to the customer for up to 30 days; you can withdraw them in Replies & offers.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

/** Splits checkOffer's messages onto the field each one is about. */
function offerFieldErrors(errors: readonly string[]) {
  const out: { title?: string; body?: string; until?: string } = {};
  for (const m of errors) {
    const key = /title/i.test(m) ? 'title' : /date|year/i.test(m) ? 'until' : 'body';
    out[key] = out[key] ? `${out[key]} ${m}` : m;
  }
  return out;
}

/** End of the chosen local day, as a whole-second UTC instant. */
const endOfDay = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return wireInstant(new Date(y!, m! - 1, day!, 23, 59, 59).getTime());
};

function ComposeOffer({ lead, payload, onClose }: { lead: Lead; payload: LeadPayload; onClose: () => void }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [until, setUntil] = useState(ymd(Date.now() + 14 * DAY));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const validUntil = until ? endOfDay(until) : null;
  const check = checkOffer(title, body, validUntil, new Date());
  const fieldErrors = tried ? offerFieldErrors(check.errors) : {};
  const partnerName = data.partner?.displayName ?? '';

  const submit = async () => {
    setTried(true);
    setServerError(null);
    if (check.errors.length) {
      const f = offerFieldErrors(check.errors);
      requestAnimationFrame(() => document.getElementById(f.title ? 'of-title' : f.body ? 'of-body' : 'of-until')?.focus());
      return;
    }
    const keys = vault.keys;
    if (!keys) return;
    setBusy(true);
    try {
      const sealed = await sealReply(payload, { title, body, validUntil }, keys, Date.now());
      if (cancelled.current) return; // Q12: closing while sealing sends nothing
      await api('POST', `/api/leads/${lead.id}/replies`, { envelope: sealed.envelope, title, body, validUntil });
      await data.reload('replies', 'overview');
      onClose();
      toast('Offer sent. The customer will see it the next time they open OX.', 'send');
    } catch (e) {
      if (cancelled.current) return;
      setServerError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title="Reply with an offer"
      subtitle={
        <>
          To anonymous mailbox <span className="mono">{lead.mailbox}</span>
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
          <BusyButton type="submit" className="btn btn-primary" id="of-send" busy={busy} busyLabel="Sending…">
            <Icon name="send" size="sm" />
            Send offer
          </BusyButton>
        </>
      }
    >
      {serverError ? (
        <Note icon="alert" alert role="alert">
          {serverError}
        </Note>
      ) : null}
      <div className="grid-2 align-start">
        <div className="stack">
          <div className="field">
            <div className="row-between">
              <label htmlFor="of-title">Offer title</label>
              <span className={title.length > MAX_REPLY_TITLE ? 'counter over' : 'counter'} aria-hidden="true">
                {title.length}/{MAX_REPLY_TITLE}
              </span>
            </div>
            <input id="of-title" className="input" autoComplete="off" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={fieldErrors.title ? 'true' : 'false'} aria-describedby="err-oftitle" />
            <FieldError id="err-oftitle" message={fieldErrors.title} />
          </div>
          <div className="field">
            <div className="row-between">
              <label htmlFor="of-body">Message</label>
              <span className={body.length > MAX_REPLY_BODY ? 'counter over' : 'counter'} aria-hidden="true">
                {body.length}/{MAX_REPLY_BODY}
              </span>
            </div>
            <textarea id="of-body" className="textarea" rows={4} value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={fieldErrors.body ? 'true' : 'false'} aria-describedby="of-body-h err-ofbody of-warn" />
            <span className="hint" id="of-body-h">
              Plain text, up to {MAX_REPLY_BODY} characters. No links, email addresses or phone numbers.
            </span>
            <FieldError id="err-ofbody" message={fieldErrors.body} />
            <p className="hint" id="of-warn" aria-live="polite">
              {check.warnings.length ? (
                <>
                  <Icon name="info" size="sm" /> {check.warnings.join(' ')} Keep it general: you don’t know when or what they bought, and the customer may find it intrusive.
                </>
              ) : null}
            </p>
          </div>
          <div className="field">
            <label htmlFor="of-until">Valid until (optional)</label>
            <input
              id="of-until"
              type="date"
              className="input"
              min={ymd(Date.now() + DAY)}
              max={ymd(Date.now() + 365 * DAY)}
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              aria-invalid={fieldErrors.until ? 'true' : 'false'}
              aria-describedby="of-until-h err-ofuntil"
            />
            <span className="hint" id="of-until-h">
              Leave empty for no end date. Up to one year ahead.
            </span>
            <FieldError id="err-ofuntil" message={fieldErrors.until} />
          </div>
          <div className="field">
            <span className="label">How customers redeem it</span>
            <p className="small">The customer shows the offer on their phone at the counter. Check the date and your business name.</p>
          </div>
        </div>
        <div className="stack-sm">
          <span className="label small">Preview in the customer’s OX app</span>
          <div className="phone-preview">
            <div className="ox-card">
              <span className="from">Offer from {partnerName}</span>
              <span className="t">{title || <span className="muted">Offer title</span>}</span>
              <span className="b">{body || <span className="muted">Your message appears here.</span>}</span>
              <span className="f">{validUntil ? `Valid until ${fmtDate(instant(validUntil), true)} · ` : ''}Show this at the counter</span>
            </div>
          </div>
          <Note icon="clock">Only this customer can read it. Their app collects it the next time they open OX, within 30 days. For their privacy, you won’t see whether it was collected or read.</Note>
        </div>
      </div>
    </Modal>
  );
}

