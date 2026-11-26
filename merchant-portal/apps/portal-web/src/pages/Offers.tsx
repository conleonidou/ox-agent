import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { CAMPAIGN_TEMPLATES, CODE_PLACEHOLDER, OFFER_TEMPLATES, fillOfferTemplate } from '@ox-portal/shared';
import { api, errorMessage } from '../lib/api';
import { ruleSummary } from '../lib/campaign-form';
import { customerLabel, DAY, fmtDate, fmtDayWords, fmtIsoDayWords, fmtUtcDay, plural } from '../lib/format';
import { campaignName } from '../lib/names';
import { can, type Campaign, type GoesLive, type NextOxUpdate, type Reply } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, EmptyState, LoadError, Loading, Note, PageHead, Tabs, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';
import { Meter } from './Home';

// ---- Offer states: only what the business can know (FR-13): "Sent", and via codes, "Used" -------

export type OfferStateKey = 'SENT' | 'USED' | 'CODE_EXPIRED' | 'ENDED' | 'WITHDRAWN' | 'FORGOTTEN';
export const offerState = (r: Reply): OfferStateKey => {
  if (r.redemption?.redeemedAt) return 'USED';
  if (r.state === 'WITHDRAWN') return 'WITHDRAWN';
  if (r.state === 'WITHDRAWN_UNSUBSCRIBED') return 'FORGOTTEN';
  if (r.state === 'WINDOW_ENDED') return 'ENDED';
  if (r.redemption && r.redemption.expiresAt <= Date.now()) return 'CODE_EXPIRED';
  return 'SENT';
};
export const OFFER_STATE: Record<OfferStateKey, { label: (r: Reply) => string; cls: string; icon: IconName }> = {
  SENT: { label: () => 'Sent', cls: 'pill', icon: 'send' },
  USED: { label: (r) => `Used ${fmtDate(r.redemption!.redeemedAt!)}`, cls: 'pill pill-ok', icon: 'check' },
  CODE_EXPIRED: { label: () => 'Code expired', cls: 'pill pill-outline', icon: 'clock' },
  ENDED: { label: () => 'No longer available (30 days passed)', cls: 'pill pill-outline', icon: 'clock' },
  WITHDRAWN: { label: () => 'Withdrawn by you', cls: 'pill pill-outline', icon: 'x' },
  FORGOTTEN: { label: () => 'Withdrawn: customer asked to be forgotten', cls: 'pill pill-outline', icon: 'x' },
};

/** Offers (redesign item 3): results and sent offers, campaigns, and the ready-made templates. */
export function Offers() {
  const { pathname } = useLocation();
  const tab = pathname.startsWith('/offers/campaigns') ? 'campaigns' : pathname.startsWith('/offers/templates') ? 'templates' : 'results';
  usePageTitle(tab === 'campaigns' ? 'Campaigns' : tab === 'templates' ? 'Offer templates' : 'Offers');
  return (
    <>
      <PageHead
        title="Offers"
        sub="What you sent, what was used at the counter, and the campaigns that invite customers to hear from you."
        actions={
          <Link className="btn btn-primary" to="/offers/check">
            <Icon name="ticket" />
            Check a code
          </Link>
        }
      />
      <Tabs
        label="Offers sections"
        current={pathname}
        items={[
          { to: '/offers', label: 'Results' },
          { to: '/offers/campaigns', label: 'Campaigns' },
          { to: '/offers/templates', label: 'Templates' },
        ]}
      />
      {tab === 'results' ? <Results /> : tab === 'campaigns' ? <Campaigns /> : <Templates />}
    </>
  );
}

type Filter = 'all' | 'open' | 'used' | 'ended';

function Results() {
  const data = useData();
  const { announce } = useFeedback();
  const [filter, setFilter] = useState<Filter>('all');
  const [withdrawing, setWithdrawing] = useState<Reply | null>(null);
  const replies = data.replies;
  const stats = data.stats;
  const leadIds = useMemo(() => new Set((data.leads ?? []).map((l) => l.id)), [data.leads]);
  const matches = (r: Reply, f: Filter) => {
    const s = offerState(r);
    return f === 'all' || (f === 'open' ? s === 'SENT' : f === 'used' ? s === 'USED' : s !== 'SENT' && s !== 'USED');
  };
  const list = (replies ?? []).filter((r) => matches(r, filter));
  const seg = (v: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === v}
      onClick={() => {
        setFilter(v);
        announce(`${plural((replies ?? []).filter((r) => matches(r, v)).length, 'offer')} shown`);
      }}
    >
      {label}
    </button>
  );
  const totals = stats?.totals;

  return (
    <>
      <section className="card card-pad stack-sm" aria-labelledby="sum-h">
        <h2 id="sum-h" className="h-16">
          Used at the counter
        </h2>
        {totals ? (
          <>
            <p className="big-num" data-testid="offers-used">
              {totals.redeemed} of {totals.issued} {totals.issued === 1 ? 'offer' : 'offers'} used
            </p>
            {totals.issued ? <Meter value={totals.redeemed} max={totals.issued} label="Offers used" /> : null}
          </>
        ) : data.errors.stats ? (
          <LoadError message={data.errors.stats} onRetry={() => void data.reload('stats')} />
        ) : (
          <Loading what="results" />
        )}
        <p className="xs muted">An offer counts as used when someone on your team checks its code and marks it as used. OX never tells you whether a customer opened or read an offer.</p>
        {stats?.offers.length ? (
          <div className="table-wrap mt-8">
            <table className="table stackable">
              <caption className="sr-only">Results by offer</caption>
              <thead>
                <tr>
                  <th scope="col">Offer</th>
                  <th scope="col">Sent</th>
                  <th scope="col">Used</th>
                  <th scope="col">Still open</th>
                </tr>
              </thead>
              <tbody>
                {stats.offers.map((o) => (
                  <tr key={o.title}>
                    <td data-label="Offer">{o.title}</td>
                    <td data-label="Sent" className="num">
                      {o.issued}
                    </td>
                    <td data-label="Used" className="num">
                      {o.redeemed}
                    </td>
                    <td data-label="Still open" className="num">
                      {o.open}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <h2 className="section-h mt-16">Sent offers</h2>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Filter offers">
          {seg('all', 'All')}
          {seg('open', 'Not used yet')}
          {seg('used', 'Used')}
          {seg('ended', 'Ended')}
        </div>
      </div>
      {data.errors.replies && !replies ? (
        <LoadError message={data.errors.replies} onRetry={() => void data.reload('replies')} />
      ) : !replies ? (
        <Loading what="offers" />
      ) : (
        <section className="card" aria-label="Sent offers">
          {list.length ? (
            <ul className="list">
              {list.map((r) => {
                const k = offerState(r);
                const st = OFFER_STATE[k];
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
                            {st.label(r)}
                          </span>
                        </div>
                        <p className="small body-muted">{r.body.split(CODE_PLACEHOLDER).join('••••')}</p>
                        <div className="meta">
                          <span>To {customerLabel(r.mailbox)}</span>
                          <span aria-hidden="true">·</span>
                          <span>Sent {fmtDate(r.sentAt)}</span>
                          {r.validUntil ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Valid until {fmtDayWords(Date.parse(r.validUntil))}</span>
                            </>
                          ) : null}
                        </div>
                        <div className="row mt-4">
                          {leadIds.has(r.leadId) ? (
                            <Link className="btn btn-ghost btn-sm" to={`/customers/${r.leadId}`} aria-label={`Open conversation for “${r.title}”`}>
                              Open conversation
                              <Icon name="chev-r" size="sm" />
                            </Link>
                          ) : null}
                          {k === 'SENT' || (k === 'CODE_EXPIRED' && r.state === 'IN_WINDOW') ? (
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
            <EmptyState
              icon="send"
              level="h2"
              title={filter === 'all' ? 'No offers sent yet' : 'Nothing here'}
              text={filter === 'all' ? 'Open a customer and choose “Send an offer”. Each offer includes a code to check at the counter.' : 'No offers match this filter.'}
              action={
                filter === 'all' ? (
                  <Link className="btn btn-secondary btn-sm" to="/customers">
                    Go to customers
                  </Link>
                ) : undefined
              }
            />
          )}
        </section>
      )}
      <div className="mt-16">
        <Note icon="info">
          <strong>Why no “delivered” or “read”?</strong> The OX app collects offers only when the customer opens it, and never reports back. That keeps private when, and whether, someone uses OX. You see “Used” when the code is
          checked at your counter.
        </Note>
      </div>
      {withdrawing ? <WithdrawDialog reply={withdrawing} onClose={() => setWithdrawing(null)} /> : null}
    </>
  );
}

export function WithdrawDialog({ reply, onClose }: { reply: Reply; onClose: () => void }) {
  const data = useData();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api('POST', `/api/replies/${reply.replyId}/withdraw`);
      await data.reload('replies', 'overview', 'stats');
      onClose();
      toast('Offer withdrawn. The customer can no longer collect it, and its code no longer works.', 'x');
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
      <p>The customer can no longer collect it, and its code will show as withdrawn at the counter. If they already collected it, it stays in their app.</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

// ---- Campaigns (inside Offers) -----------------------------------------------------------------

const LIVE = ['IN_CATALOG', 'PAUSING', 'PAUSED', 'RESUMING'];
export const isEnded = (c: Campaign) => Date.parse(c.campaign.validUntil) <= Date.now();

/** "Goes live with the next OX update, expected 15 December 2026" (redesign item 8). */
export function goesLiveText(g: GoesLive | undefined, next: NextOxUpdate): string | null {
  if (!g || !g.reason) return null;
  if (g.reason === 'SCHEDULED_START' && g.expected) return `Starts ${fmtIsoDayWords(g.expected)}`;
  if (g.expected) return `Goes live with the next OX update, expected ${fmtIsoDayWords(g.expected)}`;
  return next ? `Goes live with the next OX update, expected ${fmtIsoDayWords(next.date)}` : 'Goes live with the next OX update';
}

export function campaignStatus(c: Campaign): { label: string; cls: string; pending?: boolean } {
  if (c.status === 'WITHDRAWN') return { label: 'Cancelled', cls: 'pill pill-outline' };
  if (c.status !== 'DRAFT' && isEnded(c)) return { label: 'Ended', cls: 'pill pill-outline' };
  switch (c.status) {
    case 'DRAFT':
      return { label: 'Draft', cls: 'pill pill-dashed' };
    case 'SUBMITTED':
      return { label: 'Waiting for OX approval', cls: 'pill pill-outline' };
    case 'IN_CATALOG':
      return { label: 'Active', cls: 'pill pill-strong' };
    case 'PAUSING':
      return { label: 'Pausing with the next OX update', cls: 'pill pill-dashed', pending: true };
    case 'PAUSED':
      return { label: 'Paused', cls: 'pill' };
    case 'RESUMING':
      return { label: 'Resuming with the next OX update', cls: 'pill pill-dashed', pending: true };
  }
}

type Pending = { kind: 'toggle' | 'withdraw' | 'delete'; campaign: Campaign };

function Campaigns() {
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [pending, setPending] = useState<Pending | null>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const owner = can.manage(user.role);
  const campaigns = data.campaigns;

  const leadCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of vault.opened.values()) if (o.ok && o.lead.campaignId) m.set(o.lead.campaignId, (m.get(o.lead.campaignId) ?? 0) + 1);
    return m;
  }, [vault.opened]);

  const submit = async (c: Campaign) => {
    setSubmitting(c.id);
    try {
      const r = await api<{ campaign: Campaign }>('POST', `/api/campaigns/${encodeURIComponent(c.id)}/submit`);
      await data.reload('campaigns', 'overview');
      const w = goesLiveText(r.campaign.goesLive, data.nextOxUpdate);
      toast(w ? `Sent to OX for approval. ${w}.` : 'Sent to OX for approval.', 'send');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <>
      <div className="row-between mb-12">
        <p className="muted small max-60">Campaigns choose which of your regular customers the OX app invites to hear from you. Each customer’s phone checks this privately; you never learn who was invited, or how many.</p>
        <Link className="btn btn-primary" to="/offers/campaigns/new">
          <Icon name="plus" />
          New campaign
        </Link>
      </div>
      {data.nextOxUpdate ? (
        <Note icon="calendar">
          New campaigns and changes reach customers’ phones with the next OX update, expected <strong>{fmtIsoDayWords(data.nextOxUpdate.date)}</strong>.
        </Note>
      ) : null}
      {data.errors.campaigns && !campaigns ? (
        <LoadError message={data.errors.campaigns} onRetry={() => void data.reload('campaigns')} />
      ) : !campaigns ? (
        <Loading what="campaigns" />
      ) : campaigns.length ? (
        <div className="stack mt-16">
          {campaigns.map((c) => {
            const st = campaignStatus(c);
            const live = LIVE.includes(c.status) && !isEnded(c);
            const leads = leadCounts.get(c.id) ?? 0;
            const hid = `c-${c.id}`;
            const result = data.stats?.campaigns.find((x) => x.campaignId === c.id);
            const when = c.status !== 'WITHDRAWN' && !isEnded(c) ? goesLiveText(c.goesLive, data.nextOxUpdate) : null;
            return (
              <article key={c.id} className="card card-pad stack-sm" aria-labelledby={hid} data-testid="campaign-card">
                <div className="row-between">
                  <h3 id={hid} className="campaign-h">
                    {campaignName(c.id)}
                  </h3>
                  <div className="row">
                    <span className={st.cls}>{st.label}</span>
                    {live && owner ? (
                      <button
                        type="button"
                        className="switch"
                        role="switch"
                        aria-checked={c.status === 'IN_CATALOG' || c.status === 'RESUMING'}
                        aria-label={`${campaignName(c.id)} active`}
                        onClick={() => setPending({ kind: 'toggle', campaign: c })}
                      />
                    ) : null}
                  </div>
                </div>
                <p className="small">{ruleSummary(c.campaign.rule)}</p>
                {when ? (
                  <p className="small when" data-testid="goes-live">
                    <Icon name="calendar" size="sm" /> {when}
                  </p>
                ) : null}
                <div className="meta xs muted row gap-14">
                  <span>
                    <Icon name="clock" size="sm" /> {fmtUtcDay(c.campaign.validFrom)} – {fmtUtcDay(c.campaign.validUntil)}
                  </span>
                  <span>{vault.unlocked ? `${plural(leads, 'customer')} wrote via this campaign` : 'Unlock to count customers who wrote via it'}</span>
                  {result ? (
                    <span>
                      {result.redeemed} of {plural(result.issued, 'offer')} used
                    </span>
                  ) : null}
                </div>
                <div className="row mt-6">
                  {c.status === 'DRAFT' ? (
                    <>
                      {owner ? (
                        <BusyButton type="button" className="btn btn-primary btn-sm" busy={submitting === c.id} busyLabel="Sending…" aria-describedby={hid} onClick={() => void submit(c)}>
                          <Icon name="send" size="sm" />
                          Send to OX for approval
                        </BusyButton>
                      ) : null}
                      <Link className="btn btn-secondary btn-sm" to={`/offers/campaigns/${encodeURIComponent(c.id)}/edit`} aria-describedby={hid}>
                        <Icon name="edit" size="sm" />
                        Edit
                      </Link>
                      <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => setPending({ kind: 'delete', campaign: c })}>
                        <Icon name="trash" size="sm" />
                        Delete draft
                      </button>
                    </>
                  ) : null}
                  {c.status === 'SUBMITTED' && !isEnded(c) && owner ? (
                    <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => setPending({ kind: 'withdraw', campaign: c })}>
                      Cancel approval request
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => navigate('/offers/campaigns/custom', { state: { copyOf: c.id } })}>
                    <Icon name="copy" size="sm" />
                    Duplicate
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="card mt-16">
          <EmptyState
            icon="target"
            level="h2"
            title="No campaigns yet"
            text="Start from a ready-made campaign, such as “Win back someone you haven’t seen in a while”. It takes a minute."
            action={
              <Link className="btn btn-primary btn-sm" to="/offers/campaigns/new">
                New campaign
              </Link>
            }
          />
        </div>
      )}
      {!owner ? (
        <div className="mt-16">
          <Note icon="info">You can prepare campaigns as drafts. The business Owner sends them to OX for approval and can pause or resume them.</Note>
        </div>
      ) : null}
      {pending ? <CampaignDialog pending={pending} onClose={() => setPending(null)} /> : null}
    </>
  );
}

function CampaignDialog({ pending, onClose }: { pending: Pending; onClose: () => void }) {
  const data = useData();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = pending.campaign;
  const name = campaignName(c.id);
  const pausing = c.status === 'IN_CATALOG' || c.status === 'RESUMING';
  const next = data.nextOxUpdate ? `the next OX update, expected ${fmtIsoDayWords(data.nextOxUpdate.date)}` : 'the next OX update';

  const copy = {
    toggle: {
      title: pausing ? `Pause “${name}”?` : `Resume “${name}”?`,
      body: pausing
        ? `The pause reaches customers’ phones with ${next}, so customers may still write to you via this campaign until then.`
        : `The campaign starts again with ${next}, and runs until ${fmtUtcDay(c.campaign.validUntil)}.`,
      button: pausing ? 'Pause campaign' : 'Resume campaign',
      danger: false,
    },
    withdraw: { title: `Cancel the approval request for “${name}”?`, body: 'OX stops reviewing it and it won’t start. To send a changed version, duplicate it and send the copy.', button: 'Cancel request', danger: true },
    delete: { title: `Delete draft “${name}”?`, body: 'The draft is deleted. It was never sent to OX.', button: 'Delete draft', danger: true },
  }[pending.kind];

  const submit = async () => {
    setBusy(true);
    try {
      const id = encodeURIComponent(c.id);
      if (pending.kind === 'delete') {
        await api('DELETE', `/api/campaigns/${id}`);
        toast('Draft deleted.', 'trash');
      } else {
        const action = pending.kind === 'withdraw' ? 'withdraw' : pausing ? 'pause' : 'resume';
        const r = await api<{ campaign: Campaign }>('POST', `/api/campaigns/${id}/${action}`);
        const s = r.campaign.status;
        if (pending.kind === 'toggle')
          toast(
            s === 'PAUSING' ? `Pause requested. It takes effect with ${next}.` : s === 'RESUMING' ? `Resume requested. It takes effect with ${next}.` : `Change cancelled. The campaign stays ${s === 'PAUSED' ? 'paused' : 'active'}.`,
            'target',
          );
        else toast('Approval request cancelled.', 'x');
      }
      await data.reload('campaigns', 'overview');
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={copy.title}
      onClose={onClose}
      onSubmit={() => void submit()}
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <BusyButton type="submit" className={copy.danger ? 'btn btn-danger' : 'btn btn-primary'} busy={busy} busyLabel="Saving…">
            {copy.button}
          </BusyButton>
        </>
      }
    >
      <p>{copy.body}</p>
      {error ? (
        <Note icon="alert" alert role="alert">
          {error}
        </Note>
      ) : null}
    </Modal>
  );
}

// ---- Templates --------------------------------------------------------------------------------

function Templates() {
  const data = useData();
  const business = data.partner?.displayName ?? '';
  const expiry = fmtDayWords(Date.now() + 14 * DAY);
  return (
    <>
      <section aria-labelledby="ot-h">
        <h2 id="ot-h" className="section-h">
          Offer templates
        </h2>
        <p className="small muted mb-12">When you send an offer to a customer, you start from one of these. Each one gets a personal code automatically. You can change the wording before sending.</p>
        <div className="template-grid">
          {OFFER_TEMPLATES.map((t) => (
            <article key={t.id} className="card card-pad stack-sm" aria-labelledby={`ot-${t.id}`}>
              <h3 id={`ot-${t.id}`} className="h-16">
                {t.label}
              </h3>
              <div className="ox-card flat">
                <span className="t">{fillOfferTemplate(t.title, { business, expiry })}</span>
                <span className="b">{fillOfferTemplate(t.body, { business, expiry }).split(CODE_PLACEHOLDER).join('[code]')}</span>
              </div>
            </article>
          ))}
        </div>
      </section>
      <section aria-labelledby="ct-h" className="mt-16">
        <h2 id="ct-h" className="section-h">
          Campaign templates
        </h2>
        <p className="small muted mb-12">Ready-made campaigns in plain words. Pick one, answer a question or two, and send it to OX.</p>
        <div className="template-grid">
          {CAMPAIGN_TEMPLATES.map((t) => (
            <Link key={t.id} className="card card-pad stack-sm template-link" to={`/offers/campaigns/new/${t.id}`}>
              <span className="h-16 fw-650">{t.title}</span>
              <span className="small muted">{t.description}</span>
              <span className="small fw-600 row gap-4">
                Use this <Icon name="chev-r" size="sm" />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
