import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { DAY, fmtDate, fmtWhen, instant, plural } from '../lib/format';
import type { Reply, ReplyState } from '../lib/types';
import { useData } from '../state/data';
import { BusyButton, EmptyState, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';

/** FR-13: only what the merchant can know. Never "delivered" or "read". */
export const REPLY_STATE: Record<ReplyState, { label: string; short: string; cls: string; icon: IconName }> = {
  IN_WINDOW: { label: 'Sent · available to collect', short: 'Sent', cls: 'pill', icon: 'send' },
  WINDOW_ENDED: { label: 'No longer available (30 days passed)', short: 'Expired', cls: 'pill pill-outline', icon: 'clock' },
  WITHDRAWN: { label: 'Withdrawn by you', short: 'Withdrawn', cls: 'pill pill-outline', icon: 'x' },
  WITHDRAWN_UNSUBSCRIBED: { label: 'Withdrawn: customer unsubscribed', short: 'Unsubscribed', cls: 'pill pill-outline', icon: 'x' },
};

export const REPLY_WINDOW_MILLIS = 30 * DAY;

type Filter = 'all' | 'open' | 'ended' | 'withdrawn';

function explain(r: Reply): string {
  const end = r.sentAt + REPLY_WINDOW_MILLIS;
  switch (r.state) {
    case 'IN_WINDOW':
      return `Sent ${fmtWhen(r.sentAt)}. The customer’s app can collect it whenever they open OX, until ${fmtDate(end)}. For their privacy, you won’t see whether it was collected or read.`;
    case 'WINDOW_ENDED':
      return `Sent ${fmtDate(r.sentAt)}. It stopped being available on ${fmtDate(end)}. If the customer collected it before then, it’s still in their app.`;
    case 'WITHDRAWN':
      return 'You withdrew it, so the customer can no longer collect it. If they had already collected it, it stays in their app.';
    case 'WITHDRAWN_UNSUBSCRIBED':
      return 'The customer unsubscribed, so this offer was withdrawn automatically with their deletion request.';
  }
}

export function Replies() {
  usePageTitle('Replies & offers');
  const data = useData();
  const { announce } = useFeedback();
  const [filter, setFilter] = useState<Filter>('all');
  const [withdrawing, setWithdrawing] = useState<Reply | null>(null);
  const replies = data.replies;
  const leadIds = useMemo(() => new Set((data.leads ?? []).map((l) => l.id)), [data.leads]);

  const matches = (r: Reply, f: Filter) =>
    f === 'all' || (f === 'open' ? r.state === 'IN_WINDOW' : f === 'ended' ? r.state === 'WINDOW_ENDED' : r.state === 'WITHDRAWN' || r.state === 'WITHDRAWN_UNSUBSCRIBED');
  const list = (replies ?? []).filter((r) => matches(r, filter));
  const open = (replies ?? []).filter((r) => r.state === 'IN_WINDOW').length;

  const seg = (v: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === v}
      onClick={() => {
        setFilter(v);
        announce(`${plural((replies ?? []).filter((r) => matches(r, v)).length, 'reply', 'replies')} shown`);
      }}
    >
      {label}
    </button>
  );

  return (
    <>
      <PageHead
        title="Replies & offers"
        sub="Offers you sent in reply to leads. Only the customer can read them; their app collects them when they open OX."
        actions={
          <Link className="btn btn-primary" to="/leads">
            <Icon name="tag" />
            Reply from a lead
          </Link>
        }
      />
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Filter replies">
          {seg('all', 'All')}
          {seg('open', `Available (${open})`)}
          {seg('ended', 'Expired')}
          {seg('withdrawn', 'Withdrawn')}
        </div>
      </div>
      {data.errors.replies && !replies ? (
        <LoadError message={data.errors.replies} onRetry={() => void data.reload('replies')} />
      ) : !replies ? (
        <Loading what="replies" />
      ) : (
        <section className="card" aria-label="Replies">
          {list.length ? (
            <ul className="list">
              {list.map((r) => {
                const st = REPLY_STATE[r.state];
                return (
                  <li key={r.replyId}>
                    <div className="list-row">
                      <span className="avatar-seal">
                        <Icon name="tag" size="sm" />
                      </span>
                      <div className="grow stack-sm gap-4">
                        <div className="row-between">
                          <strong>{r.title}</strong>
                          <span className={`${st.cls} pill-wrap`} data-testid="reply-state">
                            <Icon name={st.icon} />
                            {st.label}
                          </span>
                        </div>
                        <p className="small body-muted">{r.body}</p>
                        <div className="meta">
                          <span>To anonymous mailbox</span>
                          <span className="mono">{r.mailbox}</span>
                          <span aria-hidden="true">·</span>
                          <span>{r.validUntil ? `Valid until ${fmtDate(instant(r.validUntil), true)}` : 'No end date'}</span>
                        </div>
                        <p className="xs muted">{explain(r)}</p>
                        <div className="row mt-4">
                          {leadIds.has(r.leadId) ? (
                            <Link className="btn btn-ghost btn-sm" to={`/leads/${r.leadId}`} aria-label={`Open lead for “${r.title}”`}>
                              Open lead
                              <Icon name="chev-r" size="sm" />
                            </Link>
                          ) : null}
                          {r.state === 'IN_WINDOW' ? (
                            <button type="button" className="btn btn-outline btn-sm" aria-label={`Withdraw “${r.title}”`} onClick={() => setWithdrawing(r)}>
                              Withdraw
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon="send" level="h2" title="No replies here" text={filter === 'all' ? 'To send an offer, open a lead and choose “Reply with an offer”.' : 'Nothing matches this filter.'} />
          )}
        </section>
      )}
      <div className="mt-16">
        <Note icon="info">
          <strong>Why can’t I see “delivered” or “read”?</strong> The OX app collects offers only when the customer opens it, and never reports back. That keeps private when, and whether, someone uses OX. Customers show
          the offer on their phone at the counter.
        </Note>
      </div>
      {withdrawing ? <WithdrawDialog reply={withdrawing} onClose={() => setWithdrawing(null)} /> : null}
    </>
  );
}

function WithdrawDialog({ reply, onClose }: { reply: Reply; onClose: () => void }) {
  const data = useData();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api('POST', `/api/replies/${reply.replyId}/withdraw`);
      await data.reload('replies', 'overview');
      onClose();
      toast('Offer withdrawn. The customer can no longer collect it.', 'x');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Withdraw this offer?"
      subtitle={reply.title}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Keep it
          </button>
          <BusyButton type="submit" className="btn btn-danger" busy={busy} busyLabel="Withdrawing…">
            Withdraw
          </BusyButton>
        </>
      }
    >
      <p>The customer will no longer be able to collect it. If they have already collected it, it stays in their app, and for their privacy OX can’t tell you whether they have.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}
