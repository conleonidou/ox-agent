import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { ruleSummary } from '../lib/campaign-form';
import { fmtUtcDay, plural } from '../lib/format';
import { can, type Campaign } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, EmptyState, LoadError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { Modal } from '../ui/dialog';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

const LIVE = ['IN_CATALOG', 'PAUSING', 'PAUSED', 'RESUMING'];
export const isEnded = (c: Campaign) => Date.parse(c.campaign.validUntil) <= Date.now();

/** FR-16. Catalog changes ship with app releases, so pause and resume say "with next catalog" (D4). */
export function campaignStatus(c: Campaign): { label: string; cls: string; pending?: boolean } {
  if (c.status === 'WITHDRAWN') return { label: 'Withdrawn', cls: 'pill pill-outline' };
  if (c.status !== 'DRAFT' && isEnded(c)) return { label: 'Ended', cls: 'pill pill-outline' };
  switch (c.status) {
    case 'DRAFT':
      return { label: 'Draft', cls: 'pill pill-dashed' };
    case 'SUBMITTED':
      return { label: 'Waiting for OX approval', cls: 'pill pill-outline' };
    case 'IN_CATALOG':
      return { label: 'Approved · active', cls: 'pill pill-strong' };
    case 'PAUSING':
      return { label: 'Pausing with next OX app update', cls: 'pill pill-dashed', pending: true };
    case 'PAUSED':
      return { label: 'Paused', cls: 'pill' };
    case 'RESUMING':
      return { label: 'Resuming with next OX app update', cls: 'pill pill-dashed', pending: true };
  }
}

type Filter = 'all' | 'live' | 'drafts' | 'ended';
const inFilter = (c: Campaign, f: Filter) =>
  f === 'all' ||
  (f === 'live' ? LIVE.includes(c.status) && !isEnded(c) : f === 'drafts' ? (c.status === 'DRAFT' || c.status === 'SUBMITTED') && !isEnded(c) : c.status === 'WITHDRAWN' || (c.status !== 'DRAFT' && isEnded(c)));

type Pending = { kind: 'toggle' | 'withdraw' | 'delete'; campaign: Campaign };

export function Campaigns() {
  usePageTitle('Campaigns');
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const navigate = useNavigate();
  const { announce, toast } = useFeedback();
  const [filter, setFilter] = useState<Filter>('all');
  const [pending, setPending] = useState<Pending | null>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const owner = can.manage(user.role);
  const campaigns = data.campaigns;

  const leadCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of vault.opened.values()) if (o.ok && o.lead.campaignId) m.set(o.lead.campaignId, (m.get(o.lead.campaignId) ?? 0) + 1);
    return m;
  }, [vault.opened]);

  const list = (campaigns ?? []).filter((c) => inFilter(c, filter));
  const seg = (v: Filter, label: string) => (
    <button
      type="button"
      aria-pressed={filter === v}
      onClick={() => {
        setFilter(v);
        announce(`${plural((campaigns ?? []).filter((c) => inFilter(c, v)).length, 'campaign')} shown`);
      }}
    >
      {label}
    </button>
  );

  const submit = async (c: Campaign) => {
    setSubmitting(c.id);
    try {
      await api('POST', `/api/campaigns/${encodeURIComponent(c.id)}/submit`);
      await data.reload('campaigns', 'overview');
      toast('Sent to OX for approval. Once approved, it starts with the next OX app update.', 'send');
    } catch (e) {
      toast(errorMessage(e), 'alert');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <>
      <PageHead
        title="Campaigns"
        sub="Choose which regular customers the OX app invites to hear from you. Each customer’s phone checks the rule privately; you never learn who matched, or how many."
        actions={
          <Link className="btn btn-primary" to="/campaigns/new">
            <Icon name="plus" />
            New campaign
          </Link>
        }
      />
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Filter campaigns">
          {seg('all', 'All')}
          {seg('live', 'Approved')}
          {seg('drafts', 'Drafts')}
          {seg('ended', 'Ended')}
        </div>
      </div>
      {data.errors.campaigns && !campaigns ? (
        <LoadError message={data.errors.campaigns} onRetry={() => void data.reload('campaigns')} />
      ) : !campaigns ? (
        <Loading what="campaigns" />
      ) : list.length ? (
        <div className="stack">
          {list.map((c) => {
            const st = campaignStatus(c);
            const live = LIVE.includes(c.status) && !isEnded(c);
            const leads = leadCounts.get(c.id) ?? 0;
            const hid = `c-${c.id}`;
            return (
              <article key={c.id} className="card card-pad stack-sm" aria-labelledby={hid} data-testid="campaign-card">
                <div className="row-between">
                  <h2 id={hid} className="campaign-h mono">
                    {c.id}
                  </h2>
                  <div className="row">
                    <span className={st.cls}>{st.label}</span>
                    {live && owner ? (
                      <button
                        type="button"
                        className="switch"
                        role="switch"
                        id={`sw-${c.id}`}
                        aria-checked={c.status === 'IN_CATALOG' || c.status === 'RESUMING'}
                        aria-label={`${c.id} active`}
                        onClick={() => setPending({ kind: 'toggle', campaign: c })}
                      />
                    ) : null}
                  </div>
                </div>
                <p className="small">{ruleSummary(c.campaign.rule)}</p>
                {st.pending ? (
                  <p className="xs muted">
                    <Icon name="clock" size="sm" /> Changes reach customers’ phones only when they install the next OX app update, so this can take a few weeks.
                  </p>
                ) : null}
                <div className="meta xs muted row gap-14">
                  <span>
                    <Icon name="clock" size="sm" /> {fmtUtcDay(c.campaign.validFrom)} – {fmtUtcDay(c.campaign.validUntil)}
                  </span>
                  <span>Purpose: {data.partner?.purpose}</span>
                  {vault.unlocked ? (
                    <span>
                      Leads from this campaign: <strong className="strong-text">{leads}</strong>
                    </span>
                  ) : (
                    <span>Leads from this campaign: unlock to count</span>
                  )}
                  <span>Who matched: never shown, for customers’ privacy</span>
                </div>
                <div className="row mt-6">
                  {c.status === 'DRAFT' ? (
                    <>
                      <Link className="btn btn-secondary btn-sm" to={`/campaigns/${encodeURIComponent(c.id)}/edit`} aria-describedby={hid}>
                        <Icon name="edit" size="sm" />
                        Edit draft
                      </Link>
                      {owner ? (
                        <BusyButton type="button" className="btn btn-primary btn-sm" busy={submitting === c.id} busyLabel="Sending…" aria-describedby={hid} onClick={() => void submit(c)}>
                          <Icon name="send" size="sm" />
                          Send to OX for approval
                        </BusyButton>
                      ) : null}
                      <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => setPending({ kind: 'delete', campaign: c })}>
                        <Icon name="trash" size="sm" />
                        Delete draft
                      </button>
                    </>
                  ) : null}
                  {c.status === 'SUBMITTED' && !isEnded(c) ? (
                    <>
                      <span className="small muted">
                        <Icon name="clock" size="sm" /> OX is reviewing it. Once approved, it starts with the next OX app update.
                      </span>
                      {owner ? (
                        <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => setPending({ kind: 'withdraw', campaign: c })}>
                          Cancel approval request
                        </button>
                      ) : null}
                    </>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm" aria-describedby={hid} onClick={() => navigate('/campaigns/new', { state: { copyOf: c.id } })}>
                    <Icon name="copy" size="sm" />
                    Duplicate
                  </button>
                  {leads && vault.unlocked ? (
                    <Link className="btn btn-ghost btn-sm" to="/leads" state={{ campaign: c.id }} aria-describedby={hid}>
                      View leads
                      <Icon name="chev-r" size="sm" />
                    </Link>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="card">
          <EmptyState
            icon="target"
            level="h2"
            title="No campaigns here"
            text="Create a campaign to invite regular customers to hear from you. The rule is checked privately on each customer’s phone."
            action={
              <Link className="btn btn-primary btn-sm" to="/campaigns/new">
                New campaign
              </Link>
            }
          />
        </div>
      )}
      {!owner ? (
        <div className="mt-16">
          <Note icon="info">You can create and save drafts. The business Owner sends them to OX for approval and can pause or resume them.</Note>
        </div>
      ) : null}
      <div className="mt-16">
        <Note icon="phone">
          <strong>Checked privately on customers’ phones.</strong> The OX app checks your rule on each subscriber’s phone. A match only lets OX suggest that the customer sends you a lead; they review it and decide. You never learn
          who matched.
        </Note>
      </div>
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
  const pausing = c.status === 'IN_CATALOG' || c.status === 'RESUMING';

  const copy = {
    toggle: {
      title: pausing ? `Pause “${c.id}”?` : `Resume “${c.id}”?`,
      body: pausing
        ? 'The pause reaches customers’ phones with the next OX app update, so leads from this campaign can still arrive for a while. You can still read and reply to them.'
        : `The campaign starts again with the next OX app update, and runs until ${fmtUtcDay(c.campaign.validUntil)}.`,
      button: pausing ? 'Pause campaign' : 'Resume campaign',
      danger: false,
    },
    withdraw: { title: `Cancel the approval request for “${c.id}”?`, body: 'OX stops reviewing it and it won’t start. To send a changed version, duplicate it, edit the copy and send that.', button: 'Cancel request', danger: true },
    delete: { title: `Delete draft “${c.id}”?`, body: 'The draft is deleted. It was never sent to OX.', button: 'Delete draft', danger: true },
  }[pending.kind];

  const submit = async () => {
    setBusy(true);
    try {
      const id = encodeURIComponent(c.id);
      if (pending.kind === 'delete') await api('DELETE', `/api/campaigns/${id}`);
      else {
        const action = pending.kind === 'withdraw' ? 'withdraw' : pausing ? 'pause' : 'resume';
        const r = await api<{ campaign: Campaign }>('POST', `/api/campaigns/${id}/${action}`);
        const next = r.campaign.status;
        if (pending.kind === 'toggle')
          toast(
            next === 'PAUSING'
              ? 'Pause requested. It takes effect as customers install the next OX app update.'
              : next === 'RESUMING'
                ? 'Resume requested. It takes effect with the next OX app update.'
                : `Change cancelled. The campaign stays ${next === 'PAUSED' ? 'paused' : 'active'}.`,
            'target',
          );
        else toast('Approval request cancelled.', 'x');
      }
      if (pending.kind === 'delete') toast('Draft deleted.', 'trash');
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
