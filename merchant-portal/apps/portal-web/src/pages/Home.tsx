import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useShell } from '../app/Shell';
import { api, errorMessage } from '../lib/api';
import { notificationsSupported } from '../lib/device';
import { daysUntil, fmtDate, fmtIsoDayWords, greeting, inDays, plural } from '../lib/format';
import { campaignName } from '../lib/names';
import { buildThreads, toWelcome } from '../lib/threads';
import { can, type TeamAccess, type TeamAccessMember } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { forgottenText, useVault } from '../state/vault';
import { BusyButton, Note, PageHead, SyncStatus, usePageTitle } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';

type Todo = { id: string; icon: IconName; tone?: 'alert' | 'ok' | 'info'; text: ReactNode; action?: ReactNode };

/**
 * Home is a to-do list plus results (redesign item 3): what needs doing today, in plain words, each
 * with the one action that does it. Counts are of this business's own inbox only, never of customers
 * who matched a campaign.
 */
export function Home() {
  usePageTitle('Home');
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const { requireUnlocked, openPrivacy } = useShell();
  const { toast } = useFeedback();
  const [team, setTeam] = useState<TeamAccess | null>(null);
  const [granting, setGranting] = useState<string | null>(null);
  const [notif, setNotif] = useState(() => (notificationsSupported() ? Notification.permission : 'denied'));
  const owner = can.manage(user.role);
  const readsLeads = can.readLeads(user.role);
  const handlesDeletions = can.handleDeletions(user.role);
  const p = data.partner!;

  useEffect(() => {
    if (!owner) return;
    let live = true;
    api<TeamAccess>('GET', '/api/team/access')
      .then((t) => live && setTeam(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [owner, data.tick, vault.unlocked]);

  const threads = useMemo(() => buildThreads(data.leads ?? [], data.replies, data.deletions), [data.leads, data.replies, data.deletions]);
  const welcome = threads.filter(toWelcome);
  const hidden = threads.filter((t) => t.status === 'HIDDEN').length;
  const unconfirmed = (data.leads ?? []).filter((l) => l.status === 'OPEN' && !l.receiptSignedAt).length;
  const waitingMembers = (team?.members ?? []).filter((m) => m.userId !== user.id && m.accessKey && (m.status === 'WAITING' || m.status === 'NEEDS_UPDATE'));
  const drafts = (data.campaigns ?? []).filter((c) => c.status === 'DRAFT');
  const openDeletions = (data.deletions ?? []).filter((d) => d.status !== 'COMPLETED').sort((a, b) => a.dueAt - b.dueAt);
  const autoDeletions = p.autoApplyDeletions;
  const autoReceipts = p.autoConfirmReceipts;

  const give = (m: TeamAccessMember) =>
    requireUnlocked(async () => {
      if (!m.accessKey) return;
      setGranting(m.userId);
      try {
        await vault.grantAccess(m.userId, m.accessKey.publicKey);
        toast(`${m.displayName} now has access. Their passkey unlocks the inbox from now on.`, 'users');
        setTeam(await api<TeamAccess>('GET', '/api/team/access'));
      } catch (e) {
        toast(errorMessage(e), 'alert');
      } finally {
        setGranting(null);
      }
    });

  const todos: Todo[] = [];
  const hasSealed = readsLeads ? (data.leads ?? []).some((l) => l.status !== 'REJECTED') : openDeletions.length > 0;
  if (!vault.unlocked && hasSealed && !(vault.access?.accessKey && vault.access.status === 'WAITING' && !owner))
    todos.push({
      id: 'unlock',
      icon: 'lock',
      text: readsLeads ? <>Your inbox is locked. Unlock it to read what customers sent you.</> : <>Your inbox is locked. Unlock it to handle deletion requests.</>,
      action: (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => requireUnlocked()}>
          <Icon name="unlock" size="sm" />
          Unlock
        </button>
      ),
    });
  if (!owner && vault.access?.accessKey && vault.access.status === 'WAITING')
    todos.push({ id: 'waiting', icon: 'clock', tone: 'info', text: <><strong>Waiting for access.</strong> Ask the business Owner to open the portal and tap “Give access”. Your passkey then unlocks the inbox.</> });
  for (const m of waitingMembers)
    todos.push({
      id: `give-${m.userId}`,
      icon: 'users',
      text: m.status === 'WAITING' ? <>Give {m.displayName} access to customers’ messages.</> : <>{m.displayName} needs access again after the inbox key changed.</>,
      action: (
        <BusyButton type="button" className="btn btn-primary btn-sm" busy={granting === m.userId} busyLabel="Giving access…" aria-label={`Give ${m.displayName} access`} onClick={() => give(m)}>
          Give access
        </BusyButton>
      ),
    });
  if (readsLeads && welcome.length)
    todos.push({
      id: 'welcome',
      icon: 'sparkle',
      text: <><strong>{plural(welcome.length, 'new customer')} to welcome.</strong> Send {welcome.length === 1 ? 'them' : 'each'} an offer with a code they can use at the counter.</>,
      action: (
        <Link className="btn btn-primary btn-sm" to="/customers" state={{ show: 'new' }}>
          Welcome
        </Link>
      ),
    });
  if (readsLeads && !autoReceipts && unconfirmed)
    todos.push({
      id: 'confirm',
      icon: 'receipt',
      text: <>Confirm you received {plural(unconfirmed, 'message')}. Until then, the customer’s app shows “Sent”.</>,
      action: (
        <Link className="btn btn-secondary btn-sm" to="/customers">
          Open
        </Link>
      ),
    });
  if (readsLeads)
    for (const c of drafts.slice(0, 3))
      todos.push({
        id: `draft-${c.id}`,
        icon: 'target',
        text: owner ? <>Campaign “{campaignName(c.id)}” is ready to send to OX for approval.</> : <>Campaign “{campaignName(c.id)}” is a draft. The Owner sends it to OX.</>,
        action: (
          <Link className="btn btn-secondary btn-sm" to="/offers/campaigns">
            View
          </Link>
        ),
      });
  if (handlesDeletions && openDeletions.length && (!autoDeletions || !vault.unlocked)) {
    const first = openDeletions[0]!;
    const days = daysUntil(first.dueAt);
    todos.push({
      id: 'deletions',
      icon: 'trash',
      tone: days <= 7 ? 'alert' : undefined,
      text: autoDeletions ? (
        <>{plural(openDeletions.length, 'customer')} asked to be forgotten. Unlock the inbox and their details are deleted automatically (due {inDays(days)}).</>
      ) : (
        <>
          <strong>{plural(openDeletions.length, 'deletion request')} to handle</strong>, the first due {inDays(days)} ({fmtDate(first.dueAt)}).
        </>
      ),
      action: autoDeletions ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => requireUnlocked()}>
          Unlock
        </button>
      ) : (
        <Link className="btn btn-secondary btn-sm" to="/settings/privacy">
          Handle
        </Link>
      ),
    });
  }
  if (readsLeads && hidden)
    todos.push({
      id: 'hidden',
      icon: 'alert',
      text: <>{plural(hidden, 'message')} couldn’t be opened safely, so {hidden === 1 ? 'it isn’t' : 'they aren’t'} shown. You can review and delete {hidden === 1 ? 'it' : 'them'}.</>,
      action: (
        <Link className="btn btn-secondary btn-sm" to="/customers" state={{ show: 'hidden' }}>
          Review
        </Link>
      ),
    });
  if (p.catalogStatus === 'SUBMITTED' || p.catalogStatus === 'CHANGE_REQUESTED')
    todos.push({
      id: 'approval',
      icon: 'clock',
      tone: 'info',
      text: data.nextOxUpdate ? (
        <>Your business is waiting for OX approval. Customers can find you after the next OX update, expected {fmtIsoDayWords(data.nextOxUpdate.date)}.</>
      ) : (
        <>Your business is waiting for OX approval. Customers can find you after the next OX update.</>
      ),
    });
  if (readsLeads && notif === 'default')
    todos.push({
      id: 'notify',
      icon: 'bell',
      tone: 'info',
      text: <>Get a notification on this device when new customers arrive. It shows only how many, never who or what they wrote.</>,
      action: (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            void Notification.requestPermission().then((r) => {
              setNotif(r);
              toast(r === 'granted' ? 'Notifications on for this device.' : 'Notifications stay off. You can change this in your browser settings.', 'bell');
            });
          }}
        >
          Turn on
        </button>
      ),
    });

  // Results: this business's own offers and inbox (never who matched a campaign).
  const totals = data.stats?.totals;
  const customers = threads.filter((t) => t.status !== 'HIDDEN').length;
  const firstName = (user.displayName.includes('@') ? user.displayName.split('@')[0] : user.displayName.split(/\s+/)[0]) || user.displayName;

  return (
    <>
      <PageHead title={`${greeting()}, ${firstName}`} sub={p.displayName} />
      <SyncStatus />
      {can.checkCodes(user.role) ? (
        <Link className="big-action" to="/offers/check">
          <span className="big-action-ic" aria-hidden="true">
            <Icon name="ticket" size="lg" />
          </span>
          <span className="grow">
            <span className="big-action-t">Check a code</span>
            <span className="big-action-s">A customer is showing you an offer</span>
          </span>
          <Icon name="chev-r" />
        </Link>
      ) : null}

      {vault.autoForgotten > 0 ? (
        <section className="card card-pad calm mt-16" aria-labelledby="forgot-h" role="status">
          <div className="row align-start gap-14">
            <span className="tone-ic ok" aria-hidden="true">
              <Icon name="check" />
            </span>
            <div className="grow stack-sm">
              <h2 id="forgot-h" className="h-16">
                {forgottenText(vault.autoForgotten)}
              </h2>
              <p className="small muted">If anyone on your team copied their message or offer outside the portal (a note, a screenshot), delete that copy too. The privacy log keeps only dates as proof.</p>
              <div className="row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={vault.dismissAutoForgotten}>
                  Done
                </button>
                {handlesDeletions ? (
                  <Link className="btn btn-ghost btn-sm" to="/settings/privacy">
                    Privacy log
                  </Link>
                ) : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section className="card mt-16" aria-labelledby="todo-h">
        <div className="card-head">
          <h2 id="todo-h">To do</h2>
          {todos.length ? <span className="pill">{todos.length}</span> : null}
        </div>
        {todos.length ? (
          <ul className="list mt-8 todo-list" data-testid="todo">
            {todos.map((t) => (
              <li key={t.id} className="todo">
                <span className={`tone-ic ${t.tone ?? ''}`} aria-hidden="true">
                  <Icon name={t.icon} size="sm" />
                </span>
                <p className="grow small" id={`todo-${t.id}`}>
                  {t.text}
                </p>
                {t.action ? <div className="todo-action">{t.action}</div> : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="card-pad row gap-14">
            <span className="tone-ic ok" aria-hidden="true">
              <Icon name="check" />
            </span>
            <p className="grow">
              <strong>You’re all caught up.</strong> <span className="muted">New customers appear here by themselves.</span>
            </p>
          </div>
        )}
      </section>

      {readsLeads ? (
        <section className="mt-16" aria-labelledby="res-h">
          <h2 id="res-h" className="section-h">
            Results
          </h2>
          <div className="results">
            <Link className="result" to="/offers">
              <span className="result-num" data-testid="used-summary">
                {totals ? (totals.issued ? `${totals.redeemed} of ${totals.issued}` : '0') : '–'}
              </span>
              <span className="result-label">{totals && !totals.issued ? 'offers sent so far. Welcome a customer to send the first' : 'offers used at the counter'}</span>
              {totals && totals.issued ? <Meter value={totals.redeemed} max={totals.issued} label="Offers used" /> : null}
            </Link>
            <Link className="result" to="/customers">
              <span className="result-num">{data.leads ? customers : '–'}</span>
              <span className="result-label">{customers === 1 ? 'customer asked' : 'customers asked'} to hear from you</span>
            </Link>
            <Link className="result" to="/offers/campaigns">
              <span className="result-num">{data.overview?.activeCampaigns ?? '–'}</span>
              <span className="result-label">active {data.overview?.activeCampaigns === 1 ? 'campaign' : 'campaigns'}</span>
            </Link>
          </div>
          <p className="xs muted mt-8">“Used” counts codes your team marked as used. OX never tells you whether a customer opened or read an offer.</p>
        </section>
      ) : (
        <section className="mt-16" aria-labelledby="res-h">
          <h2 id="res-h" className="section-h">
            Deletion requests
          </h2>
          <div className="results">
            <Link className="result" to="/settings/privacy">
              <span className="result-num">{openDeletions.length}</span>
              <span className="result-label">open</span>
            </Link>
            <Link className="result" to="/settings/privacy">
              <span className="result-num">{(data.deletions ?? []).filter((d) => d.status === 'COMPLETED').length}</span>
              <span className="result-label">completed</span>
            </Link>
          </div>
        </section>
      )}

      <div className="mt-16">
        <Note icon="eye-off">
          <strong>What the portal never shows.</strong> Names, contact details, spending, visit dates or which customers a campaign reached. That stays on customers’ phones.{' '}
          <button type="button" className="link-btn" onClick={openPrivacy}>
            How privacy works
          </button>
        </Note>
      </div>
    </>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <span className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}
