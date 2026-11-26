import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useMatch, useNavigate } from 'react-router';
import { newRedemptionCode, codePrefix, sealReply } from '@ox-portal/portal-core';
import { checkOffer, CODE_PLACEHOLDER, fillOfferTemplate, MAX_REPLY_BODY, MAX_REPLY_TITLE, OFFER_TEMPLATES, wireInstant, type LeadPayload } from '@ox-portal/shared';
import { useShell } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { customerLabel, DAY, daysUntil, fmtDate, fmtDayWords, fmtWhen, inDays, instant, plural } from '../lib/format';
import { campaignName, templateOf } from '../lib/names';
import { buildThreads, findThread, toWelcome, type Thread, type ThreadStatus } from '../lib/threads';
import { can, type Lead, type RejectReason, type Reply } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault, type Opened } from '../state/vault';
import { BusyButton, EmptyState, FieldError, LoadError, Loading, Note, PageHead, SyncStatus, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';
import { OFFER_STATE, WithdrawDialog, offerState } from './Offers';

/** Why a message wasn't shown (FR-7), in plain words. Such messages are never shown, even in part. */
export const REJECT_TEXT: Record<RejectReason, { short: string; long: string }> = {
  CANNOT_OPEN: { short: 'Couldn’t be opened', long: 'Your inbox couldn’t open it. It may have been meant for an older inbox key, or damaged on the way.' },
  NOT_CANONICAL: { short: 'Failed a safety check', long: 'It opened, but it isn’t exactly what the OX app sends, so it may have been altered and can’t be trusted.' },
  INVALID_PAYLOAD: { short: 'Incomplete', long: 'It opened, but some required information is missing or invalid.' },
  WRONG_PARTNER: { short: 'Meant for another business', long: 'It is addressed to a different business, so it isn’t meant for you.' },
  UNKNOWN_CAMPAIGN: { short: 'Unknown campaign', long: 'It names a campaign that isn’t one of yours, or that was never sent to OX for approval.' },
  MAILBOX_MISMATCH: { short: 'Failed a safety check', long: 'The reply address inside it doesn’t match the one it was delivered from, so it can’t be trusted.' },
  DUPLICATE: { short: 'Duplicate', long: 'You already have exactly the same message, so this copy was set aside.' },
};

const STATUS: Record<ThreadStatus, { label: string; cls: string; icon: IconName }> = {
  NEW: { label: 'New', cls: 'pill pill-strong', icon: 'sparkle' },
  SENT: { label: 'Offer sent', cls: 'pill', icon: 'send' },
  USED: { label: 'Offer used', cls: 'pill pill-ok', icon: 'check' },
  FORGETTING: { label: 'Asked to be forgotten', cls: 'pill pill-alert', icon: 'trash' },
  HIDDEN: { label: 'Not shown', cls: 'pill pill-outline', icon: 'eye-off' },
};

type Show = 'all' | 'new' | 'sent' | 'hidden';

export function Customers() {
  usePageTitle('Customers');
  const data = useData();
  const vault = useVault();
  const { announce } = useFeedback();
  const location = useLocation();
  const match = useMatch('/customers/:id');
  const id = match?.params.id;
  const [show, setShow] = useState<Show>((location.state as { show?: Show } | null)?.show ?? 'all');
  const [query, setQuery] = useState('');
  const leads = data.leads;

  const threads = useMemo(() => buildThreads(leads ?? [], data.replies, data.deletions), [leads, data.replies, data.deletions]);
  const counts = { new: threads.filter(toWelcome).length, hidden: threads.filter((t) => t.status === 'HIDDEN').length };
  const filtered = threads.filter((t) => {
    if (show === 'new' && !toWelcome(t)) return false;
    if (show === 'sent' && t.status !== 'SENT' && t.status !== 'USED') return false;
    if (show === 'hidden' && t.status !== 'HIDDEN') return false;
    if (show !== 'hidden' && show !== 'all' && t.status === 'HIDDEN') return false;
    const q = query.trim().toLowerCase();
    if (q) {
      const text = t.leads.map((l) => vault.opened.get(l.id)).map((o) => (o?.ok ? o.lead.summary.toLowerCase() : '')).join(' ');
      if (!customerLabel(t.mailbox).toLowerCase().includes(q) && !text.includes(q)) return false;
    }
    return true;
  });

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    announce(`${plural(filtered.length, 'customer')} shown`);
  }, [show, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const seg = (v: Show, label: string) => (
    <button type="button" aria-pressed={show === v} onClick={() => setShow(v)}>
      {label}
    </button>
  );
  const selected = id ? findThread(threads, id) : undefined;

  return (
    <>
      <PageHead title="Customers" sub={id ? undefined : 'People who asked to hear from you. You never see who they are, but you can send them offers.'} />
      <div className={id ? 'list-only' : ''}>
        <SyncStatus />
      </div>
      <div className={id ? 'toolbar list-only' : 'toolbar'} role="group" aria-label="Filter customers">
        <div className="seg" role="group" aria-label="Show">
          {seg('all', 'All')}
          {seg('new', counts.new ? `To welcome (${counts.new})` : 'To welcome')}
          {seg('sent', 'Offer sent')}
          {counts.hidden ? seg('hidden', `Not shown (${counts.hidden})`) : null}
        </div>
        {vault.unlocked ? (
          <div className="search">
            <Icon name="search" />
            <label className="sr-only" htmlFor="customerSearch">
              Search what customers wrote
            </label>
            <input id="customerSearch" className="input" type="search" placeholder="Search messages" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        ) : null}
      </div>
      <div className={id ? 'split has-detail' : 'split'}>
        <section className="card list-pane" aria-label="Customer list">
          <div id="customerList">
            {data.errors.leads && !leads ? (
              <LoadError message={data.errors.leads} onRetry={() => void data.reload('leads')} />
            ) : !leads ? (
              <Loading what="customers" />
            ) : filtered.length ? (
              <ul className="list">
                {filtered.map((t) => (
                  <ThreadRow key={t.mailbox} thread={t} opened={vault.opened.get(t.key.id)} unlocked={vault.unlocked} current={!!selected && selected.mailbox === t.mailbox} />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon="users"
                level="h2"
                title={threads.length ? 'Nobody here' : 'No customers yet'}
                text={
                  threads.length
                    ? 'Nobody matches this view.'
                    : 'When a customer who subscribed to you in the OX app chooses to say hello, they appear here by themselves. You don’t need to check.'
                }
                action={
                  threads.length ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setShow('all');
                        setQuery('');
                      }}
                    >
                      Show everyone
                    </button>
                  ) : undefined
                }
              />
            )}
          </div>
        </section>
        <section className="detail" aria-label="Conversation">
          {!id ? (
            <div className="card">
              <EmptyState icon="mail" level="h2" title="Choose a customer" text="Read what they sent you, send them an offer, and see whether it was used." />
            </div>
          ) : !leads ? null : !selected ? (
            <>
              <BackToList />
              <div className="card">
                <EmptyState
                  icon="trash"
                  level="h2"
                  title="This customer is no longer here"
                  text="Their messages were deleted, by your team or because they asked to be forgotten."
                  action={
                    <Link className="btn btn-secondary btn-sm" to="/customers">
                      All customers
                    </Link>
                  }
                />
              </div>
            </>
          ) : (
            <ThreadView key={selected.mailbox} thread={selected} />
          )}
        </section>
      </div>
    </>
  );
}

function ThreadRow({ thread, opened, unlocked, current }: { thread: Thread; opened: Opened | undefined; unlocked: boolean; current: boolean }) {
  const l = thread.key;
  const st = STATUS[thread.status];
  let summary;
  if (thread.status === 'HIDDEN') summary = <span className="muted">Not shown: {REJECT_TEXT[l.rejectReason ?? 'CANNOT_OPEN'].short.toLowerCase()}.</span>;
  else if (!unlocked)
    summary = (
      <>
        <span className="sealed-text" aria-hidden="true">
          ●●●●●●●●●●●●
        </span>
        <span className="sr-only">Locked. Unlock the inbox to read</span>
      </>
    );
  else if (!opened) summary = <span className="muted">Opening…</span>;
  else if (!opened.ok) summary = <span className="muted">Can’t be opened with your current inbox key.</span>;
  else summary = opened.lead.summary;
  return (
    <li>
      <Link className="list-row" to={`/customers/${l.id}`} aria-current={current ? 'true' : undefined}>
        <span className={thread.status === 'NEW' ? 'avatar-seal new' : 'avatar-seal'}>
          <Icon name={unlocked ? 'mail' : 'lock'} size="sm" />
        </span>
        <span className="grow stack-sm gap-4">
          <span className="row-between gap-8">
            <span className="small fw-650">{customerLabel(thread.mailbox)}</span>
            <span className="xs muted">{fmtWhen(thread.latestAt)}</span>
          </span>
          <span className={thread.status === 'NEW' ? 'lead-summary new' : 'lead-summary'}>{summary}</span>
          <span className="meta">
            <span className={st.cls}>
              <Icon name={st.icon} />
              <span className="sr-only">Status: </span>
              {st.label}
            </span>
            {unlocked && opened?.ok && opened.lead.campaignId ? <span className="tag">{campaignName(opened.lead.campaignId)}</span> : null}
          </span>
        </span>
      </Link>
    </li>
  );
}

function BackToList() {
  return (
    <Link className="back-link detail-back" to="/customers">
      <Icon name="chev-l" size="sm" />
      All customers
    </Link>
  );
}

function ThreadView({ thread }: { thread: Thread }) {
  const data = useData();
  const vault = useVault();
  const user = useUser();
  const { requireUnlocked } = useShell();
  const { toast } = useFeedback();
  const [dialog, setDialog] = useState<'compose' | 'delete' | null>(null);
  const [withdrawing, setWithdrawing] = useState<Reply | null>(null);
  const [signing, setSigning] = useState(false);
  const partnerName = data.partner?.displayName ?? 'you';
  const label = customerLabel(thread.mailbox);
  const visible = thread.leads.filter((l) => l.status !== 'REJECTED');
  const latest = visible[0];
  const latestOpened = latest ? vault.opened.get(latest.id) : undefined;
  const payload = latestOpened?.ok ? latestOpened.lead : null;
  const autoReceipts = data.partner?.autoConfirmReceipts ?? false;

  const replyBlocked = !latest
    ? 'This message couldn’t be opened safely, so you can’t reply to it.'
    : thread.deletion
      ? 'This customer asked to be forgotten, so you can no longer send them offers.'
      : latest.status === 'OPEN' && !latest.replyable
        ? 'You can’t send an offer to this customer: their message came from an older version of the OX app. If they send a new one from an updated app, you can.'
        : null;

  const heading = (
    <div className="stack-sm gap-2">
      <span className="xs muted">Anonymous customer</span>
      <h2 id="thread-h" className="lead-h" tabIndex={-1}>
        {label}
      </h2>
    </div>
  );

  const sign = async (l: Lead) => {
    setSigning(true);
    try {
      await vault.sign(l);
      toast(`Confirmed. The customer’s app now shows “Received by ${partnerName}”.`, 'receipt');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSigning(false);
    }
  };

  const sendOffer = () => requireUnlocked(() => setDialog('compose'));

  return (
    <>
      <BackToList />
      <article className="card" aria-labelledby="thread-h">
        <div className="card-section row-between">
          {heading}
          <span className={STATUS[thread.status].cls}>
            <Icon name={STATUS[thread.status].icon} />
            {STATUS[thread.status].label}
          </span>
        </div>
        {thread.deletion ? (
          <div className="card-section">
            <Note icon="trash" alert role="note">
              <strong>This customer asked to be forgotten.</strong>{' '}
              {data.partner?.autoApplyDeletions
                ? 'Their messages and offers are deleted automatically as soon as the inbox is unlocked.'
                : `Delete what you hold for them by ${fmtDate(thread.deletion.dueAt)} (${inDays(daysUntil(thread.deletion.dueAt))}).`}{' '}
              {can.handleDeletions(user.role) && !data.partner?.autoApplyDeletions ? <Link to="/settings/privacy">Deletion requests</Link> : null}
            </Note>
          </div>
        ) : null}
        <ol className="thread" aria-label="Conversation, oldest first">
          {[...thread.leads].reverse().map((l) => (
            <li key={l.id} className="msg msg-in">
              <MessageFromCustomer lead={l} opened={vault.opened.get(l.id)} unlocked={vault.unlocked} />
              {l.status === 'OPEN' ? (
                <div className="msg-foot">
                  {l.receiptSignedAt ? (
                    <span className="xs muted">
                      <Icon name="check" size="sm" /> Their app shows “Received by {partnerName}” {autoReceipts ? '(confirmed automatically)' : ''}
                    </span>
                  ) : vault.unlocked && vault.opened.get(l.id)?.ok && !autoReceipts ? (
                    <BusyButton type="button" className="btn btn-secondary btn-sm" id="ackBtn" busy={signing} busyLabel="Confirming…" onClick={() => void sign(l)}>
                      <Icon name="receipt" size="sm" />
                      Confirm you received it
                    </BusyButton>
                  ) : (
                    <span className="xs muted">Their app shows “Sent” until your inbox is unlocked.</span>
                  )}
                </div>
              ) : null}
            </li>
          ))}
          {thread.replies.map((r) => {
            const st = OFFER_STATE[offerState(r)];
            return (
              <li key={r.replyId} className="msg msg-out" data-testid="thread-offer">
                <div className="msg-head">
                  <span className="xs muted">Your offer · {fmtWhen(r.sentAt)}</span>
                  <span className={st.cls} data-testid="offer-state">
                    <Icon name={st.icon} />
                    {st.label(r)}
                  </span>
                </div>
                <strong className="msg-title">{r.title}</strong>
                <p className="small msg-body">{r.body.split(CODE_PLACEHOLDER).join('••••')}</p>
                <p className="xs muted">
                  {r.redemption ? 'Includes a personal code, shown only to the customer. ' : ''}
                  {r.validUntil ? `Valid until ${fmtDayWords(instant(r.validUntil))}.` : ''}
                </p>
                {r.state === 'IN_WINDOW' && !r.redemption?.redeemedAt ? (
                  <div className="row">
                    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Withdraw “${r.title}”`} onClick={() => setWithdrawing(r)}>
                      Withdraw
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        <div className="card-section thread-actions">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            id="replyBtn"
            aria-disabled={replyBlocked ? 'true' : undefined}
            aria-describedby={replyBlocked ? 'reply-why' : undefined}
            onClick={() => {
              if (!replyBlocked) sendOffer();
            }}
          >
            <Icon name="tag" />
            {thread.replies.length ? 'Send another offer' : 'Send an offer'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setDialog('delete')}>
            <Icon name="trash" />
            Delete conversation
          </button>
          {replyBlocked ? (
            <p className="hint w-full" id="reply-why">
              {replyBlocked}
            </p>
          ) : null}
        </div>
        <div className="card-section">
          <details className="tech">
            <summary>Details for OX support</summary>
            <dl className="facts">
              <dt>Reply address</dt>
              <dd className="mono xs">{thread.mailbox}</dd>
              {latest ? (
                <>
                  <dt>App version</dt>
                  <dd>{latest.replyable ? 'Current (offers possible)' : latest.status === 'SEALED' ? 'Not opened yet' : 'Older (no offers)'}</dd>
                  <dt>Reference</dt>
                  <dd className="mono xs">{latest.digest ?? '–'}</dd>
                </>
              ) : (
                <>
                  <dt>Reference</dt>
                  <dd className="mono xs">{thread.key.rejectReason}</dd>
                </>
              )}
            </dl>
          </details>
        </div>
        <div className="card-section">
          <Note icon="eye-off">
            <strong>Never in a message:</strong> name, phone, email, amounts, visit dates or counts, purchases or location. This reply address belongs to this customer’s subscription to you only.
          </Note>
        </div>
      </article>
      {dialog === 'compose' && latest && payload ? <ComposeOffer lead={latest} payload={payload} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delete' ? <DeleteThreadDialog thread={thread} onClose={() => setDialog(null)} /> : null}
      {withdrawing ? <WithdrawDialog reply={withdrawing} onClose={() => setWithdrawing(null)} /> : null}
    </>
  );
}

function MessageFromCustomer({ lead, opened, unlocked }: { lead: Lead; opened: Opened | undefined; unlocked: boolean }) {
  const { requireUnlocked } = useShell();
  if (lead.status === 'REJECTED') {
    const reason = REJECT_TEXT[lead.rejectReason ?? 'CANNOT_OPEN'];
    return (
      <Note icon="alert" alert role="note">
        <strong>Not shown: {reason.short.toLowerCase()}.</strong> {reason.long} To protect you and the customer, nothing from it is shown. You can safely delete it.
      </Note>
    );
  }
  if (!unlocked)
    return (
      <div className="lock-inline">
        <Icon name="lock" />
        <div className="grow">
          <strong>Locked</strong>
          <p className="small muted">Only your team can read customers’ messages, not OX and not the portal server.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => requireUnlocked()}>
          Unlock
        </button>
      </div>
    );
  if (!opened)
    return (
      <p className="muted" role="status">
        <span className="spinner" aria-hidden="true" /> Opening…
      </p>
    );
  if (!opened.ok)
    return (
      <Note icon="alert" alert role="note">
        <strong>This message can’t be opened with your current inbox key.</strong> {REJECT_TEXT[opened.reason].long}
      </Note>
    );
  const p = opened.lead;
  return (
    <>
      <div className="msg-head">
        <span className="xs muted">They wrote · {fmtWhen(lead.fetchedAt)}</span>
        {p.campaignId ? <span className="tag">{campaignName(p.campaignId)}</span> : null}
      </div>
      <blockquote className="quote m-0" data-testid="lead-summary">
        {p.summary}
      </blockquote>
      <p className="xs muted">
        {p.campaignId ? `They met your campaign “${campaignName(p.campaignId)}”. ` : 'They chose to write without a campaign. '}
        They approved this exact text in the OX app before sending it.
      </p>
    </>
  );
}

function DeleteThreadDialog({ thread, onClose }: { thread: Thread; onClose: () => void }) {
  const data = useData();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      for (const l of thread.leads) await api('DELETE', `/api/leads/${l.id}`);
      onClose();
      navigate('/customers');
      await data.reload('leads', 'overview');
      toast('Conversation deleted.', 'trash');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Delete this conversation?"
      subtitle={customerLabel(thread.mailbox)}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className="btn btn-danger" busy={busy} busyLabel="Deleting…">
            Delete
          </BusyButton>
        </>
      }
    >
      <p>The customer’s message is removed from the portal for your whole team. Offers you already sent stay available to them for up to 30 days unless you withdraw them first.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

// ---- Offer composer: templates first, code included automatically (redesign items 4 and 5) ------

const VALIDITY = [
  { days: 14, label: '2 weeks' },
  { days: 30, label: '1 month' },
  { days: 90, label: '3 months' },
] as const;

/** End of the chosen local day, as a whole-second UTC instant. */
const endOfDay = (ms: number) => {
  const d = new Date(ms);
  return wireInstant(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59).getTime());
};

function offerFieldErrors(errors: readonly string[]) {
  const out: { title?: string; body?: string } = {};
  for (const m of errors) {
    const key = /title/i.test(m) ? 'title' : 'body';
    out[key] = out[key] ? `${out[key]} ${m}` : m;
  }
  return out;
}

function ComposeOffer({ lead, payload, onClose }: { lead: Lead; payload: LeadPayload; onClose: () => void }) {
  const data = useData();
  const vault = useVault();
  const { toast } = useFeedback();
  const business = data.partner?.displayName ?? '';
  const suggested = templateOf(payload.campaignId)?.suggestedOffer ?? OFFER_TEMPLATES[0]!.id;
  const [templateId, setTemplateId] = useState(suggested);
  const [days, setDays] = useState<number>(14);
  const expiresMs = Date.now() + days * DAY;
  const expiry = fmtDayWords(expiresMs);
  const t = OFFER_TEMPLATES.find((x) => x.id === templateId) ?? OFFER_TEMPLATES[0]!;
  const [title, setTitle] = useState(() => fillOfferTemplate(t.title, { business, expiry }));
  const [body, setBody] = useState(() => fillOfferTemplate(t.body, { business, expiry }));
  const [edited, setEdited] = useState(false);
  const [code] = useState(() => newRedemptionCode(codePrefix(business)));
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

  // Choosing a template or a validity refills the wording (unless the person changed it by hand).
  const choose = (id: string, d: number) => {
    const tt = OFFER_TEMPLATES.find((x) => x.id === id) ?? OFFER_TEMPLATES[0]!;
    const ex = fmtDayWords(Date.now() + d * DAY);
    if (!edited || id !== templateId) {
      setTitle(fillOfferTemplate(tt.title, { business, expiry: ex }));
      setBody(fillOfferTemplate(tt.body, { business, expiry: ex }));
      setEdited(false);
    } else setBody((b) => b.split(expiry).join(ex));
    setTemplateId(id);
    setDays(d);
  };

  // The code always goes in: where {code} is, or at the end if it was removed.
  const storedBody = body.includes(CODE_PLACEHOLDER) ? body : `${body.trimEnd()} Show code ${CODE_PLACEHOLDER} at the counter.`;
  const sealedBody = storedBody.split(CODE_PLACEHOLDER).join(code);
  const validUntil = endOfDay(expiresMs);
  const check = checkOffer(title, sealedBody, validUntil, new Date());
  const fieldErrors = tried ? offerFieldErrors(check.errors) : {};

  const submit = async () => {
    setTried(true);
    setServerError(null);
    if (check.errors.length) {
      const f = offerFieldErrors(check.errors);
      requestAnimationFrame(() => document.getElementById(f.title ? 'of-title' : 'of-body')?.focus());
      return;
    }
    const keys = vault.keys;
    if (!keys) return;
    setBusy(true);
    try {
      const sealed = await sealReply(payload, { title, body: sealedBody, validUntil }, keys, Date.now());
      if (cancelled.current) return; // Q12: closing while sealing sends nothing
      await api('POST', `/api/leads/${lead.id}/replies`, {
        envelope: sealed.envelope,
        title,
        body: storedBody,
        validUntil,
        redemption: { code, ...(payload.campaignId ? { campaignId: payload.campaignId } : {}) },
      });
      await data.reload('replies', 'overview', 'stats');
      onClose();
      toast('Offer sent with its code. The customer sees it the next time they open OX.', 'send');
    } catch (e) {
      if (cancelled.current) return;
      setServerError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      sheet
      title="Send an offer"
      subtitle={`To ${customerLabel(lead.mailbox)}`}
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
          <fieldset className="stack-sm">
            <legend className="legend legend-gap">Choose an offer</legend>
            <div className="choice-list">
              {OFFER_TEMPLATES.map((o) => (
                <label className="choice" key={o.id}>
                  <input type="radio" name="of-template" value={o.id} checked={templateId === o.id} onChange={() => choose(o.id, days)} />
                  <span>
                    <span className="choice-t">{o.label}</span>
                    {o.id === suggested && payload.campaignId ? <span className="choice-s">Suggested for this campaign</span> : null}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="stack-sm">
            <legend className="legend legend-gap">Valid for</legend>
            <div className="chips">
              {VALIDITY.map((v) => (
                <label className="chip-toggle" key={v.days}>
                  <input type="radio" name="of-days" checked={days === v.days} onChange={() => choose(templateId, v.days)} />
                  <span>
                    <Icon name="check" />
                    {v.label}
                  </span>
                </label>
              ))}
            </div>
            <p className="hint">Until {expiry}.</p>
          </fieldset>
          <details className="help-details" open={tried && !!(fieldErrors.title || fieldErrors.body)}>
            <summary>Change the wording</summary>
            <div className="stack mt-8">
              <div className="field">
                <div className="row-between">
                  <label htmlFor="of-title">Title</label>
                  <span className={title.length > MAX_REPLY_TITLE ? 'counter over' : 'counter'} aria-hidden="true">
                    {title.length}/{MAX_REPLY_TITLE}
                  </span>
                </div>
                <input
                  id="of-title"
                  className="input"
                  autoComplete="off"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setEdited(true);
                  }}
                  aria-invalid={fieldErrors.title ? 'true' : 'false'}
                  aria-describedby="err-oftitle"
                />
                <FieldError id="err-oftitle" message={fieldErrors.title} />
              </div>
              <div className="field">
                <div className="row-between">
                  <label htmlFor="of-body">Message</label>
                  <span className={sealedBody.length > MAX_REPLY_BODY ? 'counter over' : 'counter'} aria-hidden="true">
                    {sealedBody.length}/{MAX_REPLY_BODY}
                  </span>
                </div>
                <textarea
                  id="of-body"
                  className="textarea"
                  rows={4}
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    setEdited(true);
                  }}
                  aria-invalid={fieldErrors.body ? 'true' : 'false'}
                  aria-describedby="of-body-h err-ofbody of-warn"
                />
                <span className="hint" id="of-body-h">
                  {CODE_PLACEHOLDER} is replaced by the customer’s personal code. If you remove it, the code is added at the end. No links, emails or phone numbers.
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
            </div>
          </details>
        </div>
        <div className="stack-sm">
          <span className="label small">What the customer sees in the OX app</span>
          <div className="phone-preview">
            <div className="ox-card">
              <span className="from">Offer from {business}</span>
              <span className="t">{title || <span className="muted">Offer title</span>}</span>
              <span className="b" data-testid="offer-preview">
                {sealedBody}
              </span>
              <span className="f">Valid until {fmtDate(expiresMs, true)}</span>
            </div>
          </div>
          <Note icon="ticket">
            <strong>Code {code}</strong> is made just for this customer. At the counter, type it into “Check a code” to see if it’s valid and mark it as used. The portal keeps only a scrambled copy.
          </Note>
          <Note icon="clock">Only this customer can read the offer. Their app collects it the next time they open OX, within 30 days. You won’t see whether they read it, only whether the code was used.</Note>
        </div>
      </div>
    </Modal>
  );
}
