import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useShell } from '../app/Shell';
import { errorMessage } from '../lib/api';
import { daysUntil, fmtDate, fmtWhen, greeting, inDays, plural } from '../lib/format';
import { can } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { useVault } from '../state/vault';
import { BusyButton, EmptyState, Note, PageHead, usePageTitle } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon, type IconName } from '../ui/icons';
import { LeadRow, openDeletionFor } from './Leads';

type Attention = { icon: IconName; alert?: boolean; text: ReactNode; to?: string; onClick?: () => void; cta: string };

/** FR-5/FR-6: counts of the merchant's own inbox, never of customers. */
export function Overview() {
  usePageTitle('Overview');
  const data = useData();
  const user = useUser();
  const vault = useVault();
  const { requireUnlocked, openPrivacy } = useShell();
  const { toast } = useFeedback();
  const [fetching, setFetching] = useState(false);
  const o = data.overview;
  const readsLeads = can.readLeads(user.role);
  const handlesDeletions = can.handleDeletions(user.role);
  const nextDays = o?.nextDeletionDue != null ? daysUntil(o.nextDeletionDue) : null;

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

  const attention: Attention[] = [];
  const sealedDeletions = (data.deletions ?? []).filter((d) => d.status === 'SEALED').length;
  const firstDue = (data.deletions ?? []).filter((d) => d.status !== 'COMPLETED').sort((a, b) => a.dueAt - b.dueAt)[0];
  if (handlesDeletions && firstDue && nextDays !== null && nextDays <= 7)
    attention.push({
      icon: 'alert',
      alert: true,
      text: (
        <>
          <strong>A customer’s deletion request is due {inDays(nextDays)}</strong> ({fmtDate(firstDue.dueAt)}). Delete what you hold and confirm it in the portal.
        </>
      ),
      to: '/deletions',
      cta: 'Handle request',
    });
  if (handlesDeletions && sealedDeletions && !vault.unlocked)
    attention.push({ icon: 'lock', text: `${plural(sealedDeletions, 'new deletion request')} to check. Unlock the inbox to see what you hold for ${sealedDeletions === 1 ? 'it' : 'them'}.`, onClick: () => requireUnlocked(), cta: 'Unlock' });
  if (readsLeads && o?.newLeads) attention.push({ icon: 'receipt', text: `${plural(o.newLeads, 'new lead')} to read and confirm. Customers see “Received” only after you confirm.`, to: '/leads', cta: 'Open leads' });
  const sealedLeads = (data.leads ?? []).filter((l) => l.status !== 'REJECTED').length;
  if (readsLeads && sealedLeads && !vault.unlocked) attention.push({ icon: 'lock', text: 'Your inbox is locked. Unlock it with your passphrase to read leads.', onClick: () => requireUnlocked(), cta: 'Unlock' });
  const rejected = (data.leads ?? []).filter((l) => l.status === 'REJECTED').length;
  if (readsLeads && rejected) attention.push({ icon: 'alert', text: `${plural(rejected, 'lead')} couldn’t be opened safely, so ${rejected === 1 ? 'it isn’t' : 'they aren’t'} shown. You can review and delete ${rejected === 1 ? 'it' : 'them'}.`, to: '/leads', cta: 'Review' });
  const drafts = (data.campaigns ?? []).filter((c) => c.status === 'DRAFT').length;
  if (readsLeads && drafts) attention.push({ icon: 'edit', text: `${plural(drafts, 'campaign draft')} not yet sent to OX for approval.`, to: '/campaigns', cta: 'View drafts' });
  if (data.partner && (data.partner.catalogStatus === 'SUBMITTED' || data.partner.catalogStatus === 'CHANGE_REQUESTED'))
    attention.push({ icon: 'clock', text: 'Your business is waiting for OX approval. Customers can send you leads once it appears in the OX app, with an app update.', to: '/settings', cta: 'View listing' });
  if (data.partner && !data.partner.relayConnected) attention.push({ icon: 'server', alert: true, text: 'This portal isn’t connected to OX yet, so new leads can’t arrive. Contact your OX partner contact.', to: '/settings', cta: 'View' });

  const tile = (to: string, allowed: boolean, icon: IconName, label: string, num: number | string, sub: string, alert = false) => {
    const inner = (
      <>
        <span className="tile-top">
          <span>{label}</span>
          <Icon name={icon} size="sm" />
        </span>
        <span className="num">{num}</span>
        <span className={alert ? 'sub alert' : 'sub'}>{sub}</span>
      </>
    );
    return allowed ? (
      <Link className="tile" to={to}>
        {inner}
      </Link>
    ) : (
      <div className="tile">{inner}</div>
    );
  };

  const recent = (data.leads ?? []).slice(0, 4);
  // Development sign-in can leave the email as the name; greet by its first part then.
  const firstName = (user.displayName.includes('@') ? user.displayName.split('@')[0] : user.displayName.split(/\s+/)[0]) || user.displayName;
  const last = data.lastFetch;

  return (
    <>
      <PageHead title={`${greeting()}, ${firstName}`} sub="Here’s what needs your attention today. OX never shows who your customers are or what they buy." />
      <section aria-label="Summary" className="tiles">
        {tile('/leads', readsLeads, 'inbox', 'New leads', o?.newLeads ?? '–', o?.newLeads ? 'To read and confirm' : 'All confirmed')}
        {tile('/replies', readsLeads, 'send', 'Offers available', o?.repliesInWindow ?? '–', 'Customers collect them in OX')}
        {tile('/deletions', handlesDeletions, 'trash', 'Deletion requests', o?.openDeletions ?? '–', o?.nextDeletionDue != null && nextDays !== null ? `Next due ${inDays(nextDays)}` : 'None open', nextDays !== null && nextDays <= 7)}
        {tile('/campaigns', readsLeads, 'target', 'Active campaigns', o?.activeCampaigns ?? '–', 'Checked on customers’ phones')}
      </section>
      <div className="grid-2 mt-16">
        <section className="card" aria-labelledby="att-h">
          <div className="card-head">
            <h2 id="att-h">Needs attention</h2>
          </div>
          {attention.length ? (
            <ul className="list mt-8">
              {attention.map((a, i) => (
                <li key={i}>
                  <div className="list-row">
                    <span className={a.alert ? 'avatar-seal alert' : 'avatar-seal'}>
                      <Icon name={a.icon} size="sm" />
                    </span>
                    <p className="grow small att-text" id={`att-${i}`}>
                      {a.text}
                    </p>
                    {a.to ? (
                      <Link className="btn btn-secondary btn-sm" to={a.to} aria-describedby={`att-${i}`}>
                        {a.cta}
                      </Link>
                    ) : (
                      <button type="button" className="btn btn-secondary btn-sm" aria-describedby={`att-${i}`} onClick={a.onClick}>
                        {a.cta}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon="check" title="You’re all caught up" text="No leads to confirm and no deletion requests due." />
          )}
        </section>
        <section className="card" aria-labelledby="relay-h">
          <div className="card-head">
            <h2 id="relay-h">{readsLeads ? 'New leads from OX' : 'New requests from OX'}</h2>
            <span className="pill">
              <Icon name="lock" />
              Private
            </span>
          </div>
          <div className="card-pad stack">
            {last ? (
              <div className="row big-num-row">
                <span className="big-num">{last.result.leads + last.result.deletions}</span>
                <span className="muted big-num-label">
                  new {last.result.leads + last.result.deletions === 1 ? 'item' : 'items'} received {fmtWhen(last.at).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}
                </span>
              </div>
            ) : (
              <p className="small">You haven’t checked for new leads since you signed in.</p>
            )}
            {last ? (
              <p className="small muted">
                {plural(last.result.leads, 'lead')}, {plural(last.result.deletions, 'deletion request')}
                {last.result.dropped ? `, ${plural(last.result.dropped, 'item')} set aside because ${last.result.dropped === 1 ? 'it wasn’t' : 'they weren’t'} for you` : ''}.
              </p>
            ) : null}
            <p className="small muted">OX can’t read leads. It only passes them on, and deletes its copy as soon as you receive it, or after 30 days. Leads stay locked until your team unlocks the inbox.</p>
            <div className="row">
              <BusyButton type="button" className="btn btn-primary" busy={fetching} busyLabel="Checking…" onClick={fetchRelay}>
                <Icon name="download" />
                {vault.unlocked ? (readsLeads ? 'Check for new leads' : 'Check for new requests') : 'Unlock and check'}
              </BusyButton>
            </div>
          </div>
        </section>
      </div>
      {readsLeads ? (
        <section className="card mt-16" aria-labelledby="recent-h">
          <div className="card-head">
            <h2 id="recent-h">Latest leads</h2>
            <Link className="btn btn-ghost btn-sm" to="/leads">
              All leads
              <Icon name="chev-r" size="sm" />
            </Link>
          </div>
          <ul className="list mt-8">
            {recent.length ? (
              recent.map((l) => <LeadRow key={l.id} lead={l} opened={vault.opened.get(l.id)} unlocked={vault.unlocked} deletion={openDeletionFor(data.deletions, l.mailbox)} />)
            ) : (
              <li>
                <EmptyState icon="inbox" title="No leads yet" text="Leads appear here when customers who subscribed to you choose to send one." />
              </li>
            )}
          </ul>
        </section>
      ) : null}
      <div className="mt-16">
        <Note icon="eye-off">
          <strong>What this dashboard never shows.</strong> Names, contact details, spend, visit dates, visit counts, locations or which customers matched a campaign. That information never leaves customers’ phones.{' '}
          <button type="button" className="link-btn" onClick={openPrivacy}>
            How privacy works
          </button>
        </Note>
      </div>
    </>
  );
}
