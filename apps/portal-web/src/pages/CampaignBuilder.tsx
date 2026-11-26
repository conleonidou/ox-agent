import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router';
import { CAMPAIGN_LIMITS, campaignJson, FICTIONAL_PROFILES, matchesFictional, type CampaignDraft, type FictionalProfile } from '@ox-portal/shared';
import { api, errorMessage } from '../lib/api';
import {
  COND_TYPES,
  describeCond,
  fromRule,
  NEGATIVE_EVENT_SEVERITIES,
  newCond,
  RELATIONSHIP_STATES,
  STATE_LABEL,
  validate,
  type CampaignForm,
  type Cmp,
  type Cond,
  type GroupOp,
  type LeafType,
} from '../lib/campaign-form';
import { DAY, fmtIsoDayWords, plural, ymd } from '../lib/format';
import { can, type Campaign } from '../lib/types';
import { useData } from '../state/data';
import { useUser } from '../state/session';
import { BusyButton, FieldError, Loading, Note, PageHead, usePageTitle } from '../ui/common';
import { useFeedback } from '../ui/feedback';
import { Icon } from '../ui/icons';

/**
 * Advanced campaign builder (redesign item 4: templates first, this under "Advanced"). FR-17..FR-20:
 * constrained blocks only, a live plain-language preview, privacy minimums, the upstream decoder.
 */
export function CampaignBuilder() {
  const match = useMatch('/offers/campaigns/:id/edit');
  const editId = match?.params.id ? decodeURIComponent(match.params.id) : null;
  const state = useLocation().state as { copyOf?: string; draft?: CampaignDraft } | null;
  const copyOf = state?.copyOf ?? null;
  const data = useData();
  usePageTitle(editId ? 'Edit campaign' : 'Build your own campaign');

  if (!data.campaigns || !data.partner) return <Loading what="campaigns" />;
  const source = data.campaigns.find((c) => c.id === (editId ?? copyOf)) ?? null;
  if (editId && source?.status !== 'DRAFT')
    return <PageHead title="This campaign can’t be edited" sub="Only drafts can be edited. To change this campaign, duplicate it and edit the copy." back={{ to: '/offers/campaigns', label: 'Campaigns' }} />;
  return <BuilderForm key={editId ?? `new:${copyOf ?? ''}:${state?.draft?.id ?? ''}`} editId={editId} source={source} draft={state?.draft ?? null} campaigns={data.campaigns} />;
}

function initialForm(editId: string | null, source: Campaign | null, draft: CampaignDraft | null): CampaignForm {
  const from = ymd(Date.now() + 7 * DAY);
  const until = ymd(Date.now() + 37 * DAY);
  if (draft && !source) return { id: draft.id, from: draft.validFrom.slice(0, 10), until: draft.validUntil.slice(0, 10), ...fromRule(draft.rule) };
  if (!source) return { id: '', from, until, op: 'all', children: [newCond('stateIn')] };
  const rule = fromRule(source.campaign.rule);
  if (editId) return { id: source.id, from: source.campaign.validFrom.slice(0, 10), until: source.campaign.validUntil.slice(0, 10), ...rule };
  return { id: `${source.id}-copy`.slice(0, 128), from, until, ...rule };
}

const mapConds = (list: Cond[], uid: string, fn: (c: Cond) => Cond | null): Cond[] =>
  list.flatMap((c) => {
    if (c.uid === uid) {
      const next = fn(c);
      return next ? [next] : [];
    }
    return c.type === 'group' ? [{ ...c, children: mapConds(c.children, uid, fn) }] : [c];
  });

function findCond(list: Cond[], uid: string): Cond | null {
  for (const c of list) {
    if (c.uid === uid) return c;
    if (c.type === 'group') {
      const inner = findCond(c.children, uid);
      if (inner) return inner;
    }
  }
  return null;
}

const profileText = (p: FictionalProfile) =>
  `${STATE_LABEL[p.state]} · ${p.counts.D30} in 30 days, ${p.counts.D365} in a year · last ${plural(p.daysSinceLastPurchase, 'day')} ago${p.negativeEvent ? ` · missed visit (${p.negativeEvent.toLowerCase()})` : ''}`;

function BuilderForm({ editId, source, draft, campaigns }: { editId: string | null; source: Campaign | null; draft: CampaignDraft | null; campaigns: Campaign[] }) {
  const data = useData();
  const user = useUser();
  const navigate = useNavigate();
  const { toast, announce } = useFeedback();
  const [form, setForm] = useState<CampaignForm>(() => initialForm(editId, source, draft));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<null | 'draft' | 'submit'>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);
  const owner = can.manage(user.role);
  const partner = data.partner!;

  const taken = useMemo(() => campaigns.map((c) => c.id).filter((id) => id !== editId), [campaigns, editId]);
  const v = useMemo(() => validate(form, partner.id, taken), [form, partner.id, taken]);
  const json = v.draft ? JSON.stringify(JSON.parse(campaignJson(v.draft)), null, 2) : null;

  useEffect(() => {
    if (focusNext.current) {
      document.getElementById(focusNext.current)?.focus();
      focusNext.current = null;
    }
  });

  const set = (patch: Partial<CampaignForm>) => setForm((f) => ({ ...f, ...patch }));
  const update = (uid: string, fn: (c: Cond) => Cond | null, focus?: string) => {
    if (focus) focusNext.current = focus;
    setForm((f) => ({ ...f, children: mapConds(f.children, uid, fn) }));
  };
  const add = (parent: string, type: LeafType | 'group') => {
    const c = newCond(type);
    focusNext.current = type === 'group' ? `${c.uid}-op` : `${c.uid}-type`;
    const siblings = parent === 'root' ? form.children : (findCond(form.children, parent) as Extract<Cond, { type: 'group' }> | null)?.children ?? [];
    if (siblings.length >= CAMPAIGN_LIMITS.maxChildren) {
      focusNext.current = null;
      toast(parent === 'root' ? `A rule can have at most ${CAMPAIGN_LIMITS.maxChildren} conditions at the top level. Group some of them to add more.` : `A group can hold at most ${CAMPAIGN_LIMITS.maxChildren} conditions.`, 'alert');
      return;
    }
    if (parent === 'root') set({ children: [...form.children, c] });
    else update(parent, (g) => (g.type === 'group' ? { ...g, children: [...g.children, c] } : g));
  };
  const remove = (uid: string) => {
    update(uid, () => null, 'add-root');
    toast('Condition removed.', 'trash', 2000);
  };

  const errorCount = Object.keys(v.fields).length + Object.keys(v.conds).length;
  const condError = (c: Cond) => (tried || v.narrow[c.uid] ? v.conds[c.uid] : undefined);

  const save = async (submit: boolean) => {
    if (busy) return;
    setTried(true);
    setServerError(null);
    if (!v.ok || !v.draft) {
      announce(`${plural(errorCount || 1, 'thing')} to fix before saving.`);
      requestAnimationFrame(() => (document.querySelector<HTMLElement>('#builderForm [aria-invalid="true"]') ?? document.querySelector<HTMLElement>('#builderForm .cond.invalid select') ?? document.getElementById('add-root'))?.focus());
      return;
    }
    setBusy(submit ? 'submit' : 'draft');
    try {
      const id = v.draft.id;
      await api('POST', '/api/campaigns', { campaign: JSON.parse(campaignJson(v.draft)) });
      if (editId && editId !== id) await api('DELETE', `/api/campaigns/${encodeURIComponent(editId)}`);
      if (submit) await api('POST', `/api/campaigns/${encodeURIComponent(id)}/submit`);
      await data.reload('campaigns', 'overview');
      navigate('/offers/campaigns');
      const next = data.nextOxUpdate ? ` It goes live with the next OX update, expected ${fmtIsoDayWords(data.nextOxUpdate.date)}, or on its start day if later.` : '';
      toast(submit ? `Sent to OX for approval.${next}` : 'Draft saved. Nothing reaches customers until OX approves it.', submit ? 'send' : 'edit');
    } catch (e) {
      setServerError(errorMessage(e));
      setBusy(null);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save(owner);
  };

  const select = (id: string, label: string, value: string, options: readonly (readonly [string, string])[], onChange: (v: string) => void) => (
    <>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="select select-sm w-auto" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v2, l]) => (
          <option key={v2} value={v2}>
            {l}
          </option>
        ))}
      </select>
    </>
  );
  const num = (c: Cond & { a: string; b: string }, key: 'a' | 'b', label: string) => (
    <>
      <label className="sr-only" htmlFor={`${c.uid}-${key}`}>
        {label}
      </label>
      <input
        id={`${c.uid}-${key}`}
        className="input input-sm input-num"
        inputMode="numeric"
        value={c[key]}
        aria-invalid={condError(c) ? 'true' : 'false'}
        aria-describedby={`err-${c.uid}`}
        onChange={(e) => update(c.uid, (x) => ({ ...x, [key]: e.target.value.trim() }) as Cond)}
      />
    </>
  );
  const CMP: readonly (readonly [Cmp, string])[] = [
    ['atLeast', 'at least'],
    ['atMost', 'at most'],
    ['between', 'between'],
  ];
  const cmpSelect = (c: Cond & { cmp: Cmp; a: string; b: string }) =>
    select(`${c.uid}-cmp`, 'Comparison', c.cmp, CMP, (value) =>
      update(c.uid, (x) => ({ ...x, cmp: value as Cmp, b: value === 'between' && !(x as typeof c).b ? String((Number((x as typeof c).a) || 0) + 10) : (x as typeof c).b }) as Cond, `${c.uid}-cmp`),
    );

  const addRow = (parent: string, allowGroup: boolean) => <AddRow parent={parent} allowGroup={allowGroup} onAdd={add} />;

  const renderCond = (c: Cond): ReactNode => {
    const err = condError(c);
    if (c.type === 'group')
      return (
        <li key={c.uid} className={err ? 'cond group invalid' : 'cond group'} id={`row-${c.uid}`}>
          <div className="cond-head">
            <span className="small group-label">Group: customer matches</span>
            {select(
              `${c.uid}-op`,
              'Group match type',
              c.op,
              [
                ['all', 'all of these'],
                ['anyOf', 'any of these'],
              ],
              (value) => update(c.uid, (x) => ({ ...x, op: value as GroupOp }), `${c.uid}-op`),
            )}
            <span className="grow" />
            <button type="button" className="icon-btn plain" aria-label="Remove group" onClick={() => remove(c.uid)}>
              <Icon name="trash" size="sm" />
            </button>
          </div>
          <ul className="rule">{joined(c.children, c.op, renderCond)}</ul>
          {addRow(c.uid, false)}
          <FieldError id={`err-${c.uid}`} message={err} />
        </li>
      );
    let body: ReactNode = null;
    if (c.type === 'stateIn')
      body = (
        <fieldset aria-describedby={`err-${c.uid}`}>
          <legend className="sr-only">Types of customer</legend>
          <div className="chips">
            {RELATIONSHIP_STATES.map((s) => (
              <label className="chip-toggle" key={s}>
                <input
                  type="checkbox"
                  id={`${c.uid}-st-${s}`}
                  checked={c.states.includes(s)}
                  aria-invalid={err ? 'true' : 'false'}
                  onChange={(e) => update(c.uid, (x) => (x.type === 'stateIn' ? { ...x, states: e.target.checked ? [...x.states, s] : x.states.filter((y) => y !== s) } : x))}
                />
                <span>
                  <Icon name="check" />
                  {STATE_LABEL[s]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      );
    else if (c.type === 'eventCount')
      body = (
        <>
          <span>Purchases in the last</span>
          {select(
            `${c.uid}-window`,
            'Time window',
            c.window,
            [
              ['D30', '30 days'],
              ['D90', '90 days'],
              ['D365', '365 days'],
            ],
            (value) => update(c.uid, (x) => ({ ...x, window: value }) as Cond),
          )}
          {cmpSelect(c)}
          {num(c, 'a', c.cmp === 'between' ? 'Minimum purchases' : 'Number of purchases')}
          {c.cmp === 'between' ? (
            <>
              <span>and</span>
              {num(c, 'b', 'Maximum purchases')}
            </>
          ) : null}
        </>
      );
    else if (c.type === 'daysSince')
      body = (
        <>
          <span>Last purchase was</span>
          {cmpSelect(c)}
          {num(c, 'a', c.cmp === 'between' ? 'Minimum days' : 'Days')}
          {c.cmp === 'between' ? (
            <>
              <span>and</span>
              {num(c, 'b', 'Maximum days')}
            </>
          ) : null}
          <span>days ago</span>
        </>
      );
    else
      body = (
        <>
          <span>The OX app noticed they missed a usual visit, with at least</span>
          {select(
            `${c.uid}-severity`,
            'Importance',
            c.severity,
            NEGATIVE_EVENT_SEVERITIES.map((s) => [s, s.toLowerCase()] as const),
            (value) => update(c.uid, (x) => ({ ...x, severity: value }) as Cond),
          )}
          <span>importance</span>
        </>
      );
    const typeLabel = COND_TYPES.find((t) => t.v === c.type)?.label ?? '';
    return (
      <li key={c.uid} className={err ? 'cond invalid' : 'cond'} id={`row-${c.uid}`}>
        <div className="cond-head">
          {select(
            `${c.uid}-type`,
            'Condition type',
            c.type,
            COND_TYPES.map((t) => [t.v, t.label] as const),
            (value) => update(c.uid, () => ({ ...newCond(value as LeafType), uid: c.uid }), `${c.uid}-type`),
          )}
          <span className="grow" />
          <button type="button" className="icon-btn plain" aria-label={`Remove condition: ${typeLabel}`} onClick={() => remove(c.uid)}>
            <Icon name="trash" size="sm" />
          </button>
        </div>
        <div className="cond-body">{body}</div>
        <FieldError id={`err-${c.uid}`} message={err} />
      </li>
    );
  };

  const previewItem = (c: Cond): ReactNode => {
    if (c.type === 'group')
      return c.children.length ? (
        <li key={c.uid}>
          {c.op === 'all' ? 'All of:' : 'Any of:'}
          <ul>{c.children.map(previewItem)}</ul>
        </li>
      ) : (
        <li key={c.uid} className="bad">
          Empty group (add a condition)
        </li>
      );
    const text = v.narrow[c.uid] ? null : describeCond(c);
    return text ? (
      <li key={c.uid}>{text}</li>
    ) : (
      <li key={c.uid} className="bad">
        {v.conds[c.uid] ?? 'Incomplete condition'}
      </li>
    );
  };

  const pct = Math.min(100, Math.round((v.stats.nodes / CAMPAIGN_LIMITS.maxNodes) * 100));
  const field = (key: 'id' | 'from' | 'until', label: string, input: ReactNode, hint?: string) => (
    <div className="field">
      <label htmlFor={`b-${key}`}>{label}</label>
      {input}
      {hint ? (
        <span className="hint" id={`b-${key}-hint`}>
          {hint}
        </span>
      ) : null}
      <FieldError id={`err-${key}`} message={tried ? v.fields[key] : undefined} />
    </div>
  );
  const invalid = (key: 'id' | 'from' | 'until') => (tried && v.fields[key] ? 'true' : 'false');

  return (
    <>
      <PageHead
        title={editId ? 'Edit campaign' : 'Build your own campaign'}
        sub="Advanced: describe which customers the OX app should invite to hear from you. Each customer’s phone checks the rule privately; you never see who was invited."
        back={{ to: '/offers/campaigns', label: 'Campaigns' }}
      />
      <form id="builderForm" className="builder" noValidate onSubmit={onSubmit}>
        <div className="stack">
          {tried && errorCount ? (
            <Note icon="alert" alert>
              <strong>{plural(errorCount, 'thing')} to fix before saving.</strong> They’re marked below.
            </Note>
          ) : null}
          {serverError ? (
            <Note icon="alert" alert role="alert">
              {serverError}
            </Note>
          ) : null}
          <section className="card card-pad stack" aria-labelledby="b-basics">
            <h2 id="b-basics">Basics</h2>
            {field(
              'id',
              'Campaign name',
              <input
                id="b-id"
                className="input mono"
                maxLength={128}
                autoComplete="off"
                spellCheck={false}
                value={form.id}
                onChange={(e) => set({ id: e.target.value.trim() })}
                aria-invalid={invalid('id')}
                aria-describedby="b-id-hint err-id"
              />,
              'A short name without spaces that you, your team and OX will recognise. It appears on leads from this campaign, and can’t be changed once OX approves it. For example: welcome-back-december.',
            )}
            <div className="field">
              <span className="label">Purpose</span>
              <div className="row">
                <span className="pill">
                  <Icon name="check" />
                  {partner.purpose}
                </span>
                <span className="hint">Chosen at setup. To change it, request a change in Settings, Business.</span>
              </div>
            </div>
            <div className="grid-2">
              {field('from', 'Starts', <input id="b-from" type="date" className="input" value={form.from} onChange={(e) => set({ from: e.target.value })} aria-invalid={invalid('from')} aria-describedby="err-from" />)}
              {field(
                'until',
                'Ends',
                <input id="b-until" type="date" className="input" value={form.until} onChange={(e) => set({ until: e.target.value })} aria-invalid={invalid('until')} aria-describedby="b-until-hint err-until" />,
                `The campaign stops as this day begins (midnight UTC, which is 2 or 3 am in Cyprus), so the day before is its last full day. At most ${CAMPAIGN_LIMITS.maxValidityMillis / DAY} days.${data.nextOxUpdate ? ` It can’t reach phones before the next OX update, expected ${fmtIsoDayWords(data.nextOxUpdate.date)}.` : ''}`,
              )}
            </div>
          </section>
          <section className="card card-pad stack" aria-labelledby="b-rule">
            <div className="row-between">
              <h2 id="b-rule">Which customers to invite</h2>
              <div className="row">
                <label htmlFor="b-op" className="small rule-label">
                  Customer must match
                </label>
                <select id="b-op" className="select select-sm w-auto" value={form.op} onChange={(e) => set({ op: e.target.value as GroupOp })}>
                  <option value="all">all conditions</option>
                  <option value="anyOf">any condition</option>
                </select>
              </div>
            </div>
            <ul className="rule" id="ruleList">
              {joined(form.children, form.op, renderCond)}
            </ul>
            {addRow('root', true)}
            <FieldError id="err-rule" message={tried || v.decoder ? v.fields.rule : undefined} />
            <details>
              <summary>Why can’t I target by age, spend or location?</summary>
              <p className="small muted mt-8">
                Rules can only use what the OX app already knows on the customer’s own phone about their visits to your business: how regular they are, how many purchases in a period, days since the last one, and missed visits.
                Nothing about other businesses, and nothing leaves the phone. Number ranges must be wide enough that a lead from the campaign can’t reveal an exact purchase count or date.
              </p>
            </details>
          </section>
        </div>
        <aside className="side" aria-label="Preview">
          <section className="card card-pad stack-sm" aria-labelledby="pv-h">
            <h2 id="pv-h">Your rule in plain words</h2>
            <div aria-live="polite" data-testid="rule-preview">
              {form.children.length ? (
                <>
                  <p>
                    <strong>The OX app invites a customer when {form.op === 'all' ? 'all of these are true' : 'any of these is true'}:</strong>
                  </p>
                  <ul className="preview-list">{form.children.map(previewItem)}</ul>
                </>
              ) : (
                <p className="muted small">Add a condition to see the preview.</p>
              )}
            </div>
            <div className="mt-8">
              <Note icon="phone">
                Checked privately on each subscriber’s phone. If they match, OX may suggest they send you a lead such as <em>“I’m a regular customer and would welcome offers.”</em> The customer reviews it and decides. You learn
                nothing unless they send it, and then only that they met this rule. That’s why number ranges must be wide enough not to reveal an exact count or date.
              </Note>
            </div>
          </section>
          <section className="card card-pad stack-sm" aria-labelledby="sm-h">
            <div className="row-between">
              <h2 id="sm-h" className="h-16">
                Test on made-up customers
              </h2>
              <span className="pill pill-dashed">
                <Icon name="flask" />
                Made up
              </span>
            </div>
            <div data-testid="samples">
              {v.rule ? (
                FICTIONAL_PROFILES.map((p) => {
                  const m = matchesFictional(v.rule!, p);
                  return (
                    <div className="sample" key={p.label}>
                      <div>
                        <div className="fw-600">{p.label}</div>
                        <div className="xs muted">{profileText(p)}</div>
                      </div>
                      <span className={m ? 'pill pill-strong' : 'pill pill-outline'}>
                        {m ? (
                          <>
                            <Icon name="check" />
                            Eligible
                          </>
                        ) : (
                          'Not eligible'
                        )}
                      </span>
                    </div>
                  );
                })
              ) : (
                <p className="small muted">Fix the conditions marked in red to test the rule.</p>
              )}
            </div>
            <p className="xs muted">Invented examples only, to check that the rule does what you mean. It says nothing about your real customers.</p>
          </section>
          <section className="card card-pad stack-sm" aria-labelledby="lm-h">
            <h2 id="lm-h" className="h-16">
              Rule size
            </h2>
            <div className="stack-sm">
              <div className="row-between small">
                <span>Building blocks used</span>
                <span className="mono">
                  {v.stats.nodes} / {CAMPAIGN_LIMITS.maxNodes}
                </span>
              </div>
              <div className="meter" role="meter" aria-label="Building blocks used" aria-valuemin={0} aria-valuemax={CAMPAIGN_LIMITS.maxNodes} aria-valuenow={v.stats.nodes}>
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="row-between small mt-4">
                <span>Groups inside groups</span>
                <span className="mono">
                  {v.stats.depth} / {CAMPAIGN_LIMITS.maxDepth}
                </span>
              </div>
            </div>
            <details>
              <summary>Exact data sent to OX (for reviewers)</summary>
              {json ? (
                <pre className="code" tabIndex={0} aria-label="Exact campaign data" data-testid="campaign-json">
                  {json}
                </pre>
              ) : (
                <p className="small muted mt-8">Complete the fields and conditions to see it.</p>
              )}
              <p className="xs muted mt-6">This is exactly what OX receives and what the OX app checks. You don’t need to read it; it’s here so anyone can verify that nothing else is sent.</p>
            </details>
          </section>
        </aside>
        <div className="row builder-actions">
          {owner ? (
            <BusyButton type="submit" className="btn btn-primary btn-lg" busy={busy === 'submit'} busyLabel="Sending…">
              <Icon name="send" />
              Send to OX for approval
            </BusyButton>
          ) : null}
          <BusyButton type="button" className={owner ? 'btn btn-secondary btn-lg' : 'btn btn-primary btn-lg'} busy={busy === 'draft'} busyLabel="Saving…" onClick={() => void save(false)}>
            Save draft
          </BusyButton>
          <button type="button" className="btn btn-ghost btn-lg" onClick={() => navigate('/offers/campaigns')}>
            Cancel
          </button>
          {!owner ? <p className="small muted w-full">Your business Owner sends drafts to OX for approval.</p> : null}
        </div>
      </form>
    </>
  );
}

function joined(list: Cond[], op: GroupOp, render: (c: Cond) => ReactNode): ReactNode[] {
  return list.flatMap((c, i) => [
    i ? (
      <li key={`j-${c.uid}`} className="joiner" aria-hidden="true">
        {op === 'all' ? 'and' : 'or'}
      </li>
    ) : null,
    render(c),
  ]);
}

function AddRow({ parent, allowGroup, onAdd }: { parent: string; allowGroup: boolean; onAdd: (parent: string, type: LeafType | 'group') => void }) {
  const [type, setType] = useState<LeafType>('stateIn');
  return (
    <div className="row mt-4">
      <label className="sr-only" htmlFor={`add-${parent}`}>
        Condition to add
      </label>
      <select id={`add-${parent}`} className="select select-sm w-auto" value={type} onChange={(e) => setType(e.target.value as LeafType)}>
        {COND_TYPES.map((t) => (
          <option key={t.v} value={t.v}>
            {t.label}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAdd(parent, type)}>
        <Icon name="plus" size="sm" />
        Add condition
      </button>
      {allowGroup ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAdd(parent, 'group')}>
          <Icon name="plus" size="sm" />
          Add group
        </button>
      ) : null}
    </div>
  );
}
