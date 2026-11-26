import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CAMPAIGN_DURATIONS, CAMPAIGN_TEMPLATES, campaignJson, campaignTemplate, decodeDraft, draftFromTemplate, OFFER_TEMPLATES, privacyIssues } from '@ox-portal/shared';
import { api, errorMessage } from '../lib/api';
import { ruleSummary } from '../lib/campaign-form';
import { DAY, fmtIsoDayWords, ymd } from '../lib/format';
import { newCampaignId } from '../lib/names';
import { can, type Campaign } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { BusyButton, FieldError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';
import { goesLiveText } from './Offers';

/**
 * New campaign, templates first (redesign item 4): pick a goal in plain words, answer one or two
 * questions, choose when it starts. The rule itself stays hidden; the full builder is "Advanced".
 */
export function CampaignNew() {
  const { template } = useParams();
  const t = template ? campaignTemplate(template) : null;
  usePageTitle(t ? t.title : 'New campaign');
  if (template && !t) return <PageHead title="Template not found" back={{ to: '/offers/campaigns/new', label: 'New campaign' }} />;
  return t ? <TemplateForm key={t.id} templateId={t.id} /> : <TemplatePicker />;
}

function TemplatePicker() {
  return (
    <>
      <PageHead title="New campaign" sub="What would you like to do? Pick the closest; you can adjust it next." back={{ to: '/offers/campaigns', label: 'Campaigns' }} />
      <ul className="template-grid plain-list" aria-label="Campaign templates">
        {CAMPAIGN_TEMPLATES.map((t) => (
          <li key={t.id}>
            <Link className="card card-pad stack-sm template-link" to={`/offers/campaigns/new/${t.id}`}>
              <span className="h-16 fw-650">{t.title}</span>
              <span className="small muted">{t.description}</span>
              <span className="small fw-600 row gap-4">
                Choose <Icon name="chev-r" size="sm" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="card card-pad mt-16 row-between">
        <div className="grow">
          <h2 className="h-16">Advanced: build your own rule</h2>
          <p className="small muted">Combine conditions yourself, with the same privacy checks.</p>
        </div>
        <Link className="btn btn-secondary" to="/offers/campaigns/custom">
          Open the rule builder
        </Link>
      </div>
    </>
  );
}

const todayUtc = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

function TemplateForm({ templateId }: { templateId: string }) {
  const t = campaignTemplate(templateId)!;
  const data = useData();
  const user = useUser();
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const owner = can.manage(user.role);
  const [choices, setChoices] = useState<Record<string, string>>(() => Object.fromEntries(t.params.map((p) => [p.key, p.defaultValue])));
  const [duration, setDuration] = useState('90');
  const [startMode, setStartMode] = useState<'asap' | 'date'>('asap');
  const [startDay, setStartDay] = useState(ymd(Date.now() + 30 * DAY));
  const [dateError, setDateError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'draft' | 'submit'>(null);
  const [error, setError] = useState<string | null>(null);
  const partner = data.partner;
  const next = data.nextOxUpdate;

  const startMillis = startMode === 'asap' ? todayUtc() : Date.parse(`${startDay}T00:00:00Z`);
  const taken = (data.campaigns ?? []).map((c) => c.id);
  const id = useMemo(() => newCampaignId(t.id, Number.isNaN(startMillis) ? Date.now() : startMillis, taken), [t.id, startMillis, taken.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const draft = partner && !Number.isNaN(startMillis) ? draftFromTemplate(t, { id, merchantId: partner.id, choices, startMillis, durationDays: Number(duration) }) : null;
  const ok = draft ? decodeDraft(draft).kind !== 'rejected' && privacyIssues(draft.rule).length === 0 : false;
  const offer = OFFER_TEMPLATES.find((o) => o.id === t.suggestedOffer);
  const startDayText = startMode === 'asap' ? null : fmtIsoDayWords(startDay);
  const liveText =
    startMode === 'date' && next && startDay > next.date
      ? `Starts ${startDayText}`
      : startMode === 'date' && !next
        ? `Starts ${startDayText}, or with the next OX update if that is later`
        : next
          ? `Goes live with the next OX update, expected ${fmtIsoDayWords(next.date)}`
          : 'Goes live with the next OX update';

  if (!partner || !data.campaigns) return <Loading what="the campaign" />;

  const save = async (submit: boolean, e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !draft) return;
    if (startMode === 'date') {
      const ms = Date.parse(`${startDay}T00:00:00Z`);
      if (Number.isNaN(ms) || ms < todayUtc()) {
        setDateError('Choose today or a later day.');
        document.getElementById('cn-date')?.focus();
        return;
      }
    }
    setDateError(null);
    if (!ok) {
      setError('This combination can’t be used. Choose another answer and try again.');
      return;
    }
    setBusy(submit ? 'submit' : 'draft');
    setError(null);
    try {
      await api('POST', '/api/campaigns', { campaign: JSON.parse(campaignJson(draft)) });
      let saved: Campaign | null = null;
      if (submit) saved = (await api<{ campaign: Campaign }>('POST', `/api/campaigns/${encodeURIComponent(draft.id)}/submit`)).campaign;
      await data.reload('campaigns', 'overview');
      navigate('/offers/campaigns');
      const when = saved ? goesLiveText(saved.goesLive, next) : null;
      toast(submit ? `Sent to OX for approval.${when ? ` ${when}.` : ''}` : 'Draft saved. Nothing reaches customers until OX approves it.', submit ? 'send' : 'edit');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead title={t.title} sub={t.description} back={{ to: '/offers/campaigns/new', label: 'All campaign templates' }} />
      <form className="campaign-form stack" noValidate onSubmit={(e) => void save(owner, e)}>
        {error ? (
          <Note icon="alert" alert role="alert">
            {error}
          </Note>
        ) : null}
        {t.params.map((p) => (
          <fieldset key={p.key} className="card card-pad stack-sm">
            <legend className="legend-card">{p.question}</legend>
            <div className="choice-list">
              {p.options.map((o) => (
                <label className="choice" key={o.value}>
                  <input type="radio" name={`cn-${p.key}`} value={o.value} checked={choices[p.key] === o.value} onChange={() => setChoices((c) => ({ ...c, [p.key]: o.value }))} />
                  <span className="choice-t">{o.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <fieldset className="card card-pad stack-sm">
          <legend className="legend-card">When should it start?</legend>
          <div className="choice-list">
            <label className="choice">
              <input type="radio" name="cn-start" checked={startMode === 'asap'} onChange={() => setStartMode('asap')} />
              <span>
                <span className="choice-t">As soon as possible</span>
                <span className="choice-s">{next ? `With the next OX update, expected ${fmtIsoDayWords(next.date)}` : 'With the next OX update'}</span>
              </span>
            </label>
            <label className="choice">
              <input type="radio" name="cn-start" checked={startMode === 'date'} onChange={() => setStartMode('date')} />
              <span>
                <span className="choice-t">On a day I choose</span>
                <span className="choice-s">For example, for a seasonal offer</span>
              </span>
            </label>
          </div>
          {startMode === 'date' ? (
            <div className="field">
              <label htmlFor="cn-date">Start day</label>
              <input id="cn-date" type="date" className="input w-auto" min={ymd(Date.now())} value={startDay} onChange={(e) => setStartDay(e.target.value)} aria-invalid={dateError ? 'true' : 'false'} aria-describedby="cn-date-h err-cn-date" />
              <span className="hint" id="cn-date-h">
                {startDayText ? `${startDayText}. ` : ''}It can’t start before the next OX update reaches customers’ phones.
              </span>
              <FieldError id="err-cn-date" message={dateError} />
            </div>
          ) : null}
        </fieldset>
        <fieldset className="card card-pad stack-sm">
          <legend className="legend-card">How long should it run?</legend>
          <div className="chips">
            {CAMPAIGN_DURATIONS.map((d) => (
              <label className="chip-toggle" key={d.value}>
                <input type="radio" name="cn-duration" checked={duration === d.value} onChange={() => setDuration(d.value)} />
                <span>
                  <Icon name="check" />
                  {d.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <section className="card card-pad stack-sm summary-card" aria-labelledby="cn-sum">
          <h2 id="cn-sum" className="h-16">
            In plain words
          </h2>
          <p data-testid="template-summary">{draft ? ruleSummary(draft.rule) : ''}</p>
          <p className="small when" data-testid="template-goes-live">
            <Icon name="calendar" size="sm" /> {liveText}
          </p>
          {offer ? (
            <p className="small muted">
              When these customers write to you, the portal suggests the offer “{offer.label}”, with a code for the counter.
            </p>
          ) : null}
          <Note icon="phone">
            Each customer’s phone checks this privately. You never learn who was invited, or how many. If they write to you, you only learn that they fit this campaign.
          </Note>
          <details className="tech">
            <summary>Campaign name for OX</summary>
            <p className="small mt-8">
              <span className="mono">{id}</span>. OX uses it to recognise the campaign; it can’t be changed later.
            </p>
          </details>
        </section>

        <div className="row form-actions">
          {owner ? (
            <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy === 'submit'} busyLabel="Sending…">
              <Icon name="send" />
              Send to OX for approval
            </BusyButton>
          ) : null}
          <BusyButton type="button" className={owner ? 'btn btn-secondary btn-lg' : 'btn btn-primary btn-lg'} busy={busy === 'draft'} busyLabel="Saving…" onClick={() => void save(false)}>
            Save draft
          </BusyButton>
          <Link className="btn btn-ghost btn-lg" to="/offers/campaigns/custom" state={draft ? { draft } : undefined}>
            Advanced: change the rule
          </Link>
          {!owner ? <p className="small muted w-full">Your business Owner sends drafts to OX for approval.</p> : null}
        </div>
      </form>
    </>
  );
}
