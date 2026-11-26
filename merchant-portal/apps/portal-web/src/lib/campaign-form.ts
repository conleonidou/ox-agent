import {
  CAMPAIGN_LIMITS,
  ID,
  NEGATIVE_EVENT_SEVERITIES,
  PRIVACY_MINIMUMS,
  RELATIONSHIP_STATES,
  decodeDraft,
  describeRule,
  privacyIssues,
  type CampaignDraft,
  type CampaignRejection,
  type NegativeEventSeverity,
  type RelationshipState,
  type RuleJson,
} from '@ox-portal/shared';
import { DAY } from './format';

/**
 * The campaign builder's editable model (FR-17). Blocks hold raw input text so the form can show
 * what the user typed; `toRule` turns a valid tree into DSL v1 data, and every check is keyed by the
 * same path `privacyIssues` reports (`rule.all[0].anyOf[1]`), so its messages land on the right block.
 */

export type Cmp = 'atLeast' | 'atMost' | 'between';
export type Window = 'D30' | 'D90' | 'D365';
export type LeafType = 'stateIn' | 'eventCount' | 'daysSince' | 'negative';
export type GroupOp = 'all' | 'anyOf';

export type Cond =
  | { uid: string; type: 'stateIn'; states: RelationshipState[] }
  | { uid: string; type: 'eventCount'; window: Window; cmp: Cmp; a: string; b: string }
  | { uid: string; type: 'daysSince'; cmp: Cmp; a: string; b: string }
  | { uid: string; type: 'negative'; severity: NegativeEventSeverity }
  | { uid: string; type: 'group'; op: GroupOp; children: Cond[] };

export type CampaignForm = { id: string; from: string; until: string; op: GroupOp; children: Cond[] };

export const STATE_LABEL: Record<RelationshipState, string> = {
  NEW: 'New',
  OCCASIONAL: 'Occasional',
  REGULAR: 'Regular',
  AT_RISK: 'At risk',
  LAPSED: 'Lapsed',
  RETURNED: 'Returned',
  DORMANT: 'Dormant',
};
export const COND_TYPES: readonly { v: LeafType; label: string }[] = [
  { v: 'stateIn', label: 'How regular they are' },
  { v: 'eventCount', label: 'Number of purchases' },
  { v: 'daysSince', label: 'Days since last purchase' },
  { v: 'negative', label: 'Missed a usual visit' },
];
export { NEGATIVE_EVENT_SEVERITIES, RELATIONSHIP_STATES };

let counter = 0;
export const uid = () => `c${++counter}`;

export function newCond(type: LeafType | 'group'): Cond {
  switch (type) {
    case 'stateIn':
      return { uid: uid(), type, states: ['REGULAR'] };
    case 'eventCount':
      return { uid: uid(), type, window: 'D30', cmp: 'atLeast', a: '4', b: '' };
    case 'daysSince':
      return { uid: uid(), type, cmp: 'atLeast', a: '21', b: '' };
    case 'negative':
      return { uid: uid(), type, severity: 'MEDIUM' };
    case 'group':
      return { uid: uid(), type: 'group', op: 'anyOf', children: [newCond('stateIn')] };
  }
}

const isInt = (s: string) => /^\d{1,4}$/.test(s.trim());

function boundsOf(c: { cmp: Cmp; a: string; b: string }): { min?: number; max?: number } {
  if (c.cmp === 'atLeast') return { min: Number(c.a) };
  if (c.cmp === 'atMost') return { max: Number(c.a) };
  return { min: Number(c.a), max: Number(c.b) };
}

/** Input errors for one block (before privacy checks): missing, out-of-range or reversed numbers. */
export function inputError(c: Cond): string | null {
  if (c.type === 'stateIn') return c.states.length ? null : 'Choose at least one type of customer.';
  if (c.type === 'eventCount' || c.type === 'daysSince') {
    const limit = c.type === 'eventCount' ? CAMPAIGN_LIMITS.maxEventCount : CAMPAIGN_LIMITS.maxDays;
    const unit = c.type === 'eventCount' ? 'purchases' : 'days';
    if (!isInt(c.a) || Number(c.a) > limit) return `Enter a whole number from 0 to ${limit} ${unit}.`;
    if (c.cmp === 'between') {
      if (!isInt(c.b) || Number(c.b) > limit) return `Enter a whole number from 0 to ${limit} ${unit} for the upper bound.`;
      if (Number(c.a) > Number(c.b)) return 'The first number must not be larger than the second.';
    }
    return null;
  }
  if (c.type === 'group') {
    if (!c.children.length) return 'A group needs at least one condition.';
    if (c.children.length > CAMPAIGN_LIMITS.maxChildren) return `A group can hold at most ${CAMPAIGN_LIMITS.maxChildren} conditions.`;
  }
  return null;
}

/** DSL v1 for one block, or null if any block inside it has an input error. */
export function condRule(c: Cond): RuleJson | null {
  if (inputError(c)) return null;
  switch (c.type) {
    case 'stateIn':
      return { stateIn: RELATIONSHIP_STATES.filter((s) => c.states.includes(s)) };
    case 'eventCount':
      return { eventCount: { window: c.window, ...boundsOf(c) } };
    case 'daysSince':
      return { daysSinceLastPurchase: boundsOf(c) };
    case 'negative':
      return { negativeEventAtLeast: c.severity };
    case 'group': {
      const kids = c.children.map(condRule);
      if (kids.some((k) => k === null)) return null;
      return c.op === 'all' ? { all: kids as RuleJson[] } : { anyOf: kids as RuleJson[] };
    }
  }
}

export function toRule(f: Pick<CampaignForm, 'op' | 'children'>): RuleJson | null {
  if (!f.children.length) return null;
  const kids = f.children.map(condRule);
  if (kids.some((k) => k === null)) return null;
  return f.op === 'all' ? { all: kids as RuleJson[] } : { anyOf: kids as RuleJson[] };
}

/** The builder tree for an existing rule (editing a draft, duplicating a campaign). */
export function fromRule(rule: RuleJson): Pick<CampaignForm, 'op' | 'children'> {
  const leaf = (r: RuleJson): Cond => {
    if ('all' in r) return { uid: uid(), type: 'group', op: 'all', children: r.all.map(leaf) };
    if ('anyOf' in r) return { uid: uid(), type: 'group', op: 'anyOf', children: r.anyOf.map(leaf) };
    if ('stateIn' in r) return { uid: uid(), type: 'stateIn', states: [...r.stateIn] };
    if ('negativeEventAtLeast' in r) return { uid: uid(), type: 'negative', severity: r.negativeEventAtLeast };
    const b = 'eventCount' in r ? r.eventCount : r.daysSinceLastPurchase;
    const cmp: Cmp = b.min !== undefined && b.max !== undefined ? 'between' : b.min !== undefined ? 'atLeast' : 'atMost';
    const a = String(cmp === 'atMost' ? b.max : b.min);
    const bb = cmp === 'between' ? String(b.max) : '';
    return 'eventCount' in r ? { uid: uid(), type: 'eventCount', window: r.eventCount.window, cmp, a, b: bb } : { uid: uid(), type: 'daysSince', cmp, a, b: bb };
  };
  if ('all' in rule) return { op: 'all', children: rule.all.map(leaf) };
  if ('anyOf' in rule) return { op: 'anyOf', children: rule.anyOf.map(leaf) };
  return { op: 'all', children: [leaf(rule)] };
}

/** Every block with its `privacyIssues` path, depth-first. */
export function withPaths(f: Pick<CampaignForm, 'op' | 'children'>): { cond: Cond; path: string }[] {
  const out: { cond: Cond; path: string }[] = [];
  const walk = (list: Cond[], op: GroupOp, base: string) =>
    list.forEach((c, i) => {
      const path = `${base}.${op}[${i}]`;
      out.push({ cond: c, path });
      if (c.type === 'group') walk(c.children, c.op, path);
    });
  walk(f.children, f.op, 'rule');
  return out;
}

export function ruleStats(f: Pick<CampaignForm, 'children'>): { nodes: number; depth: number } {
  const walk = (c: Cond): { nodes: number; depth: number } =>
    c.type === 'group'
      ? c.children.reduce((acc, k) => {
          const s = walk(k);
          return { nodes: acc.nodes + s.nodes, depth: Math.max(acc.depth, s.depth + 1) };
        }, { nodes: 1, depth: 1 })
      : { nodes: 1, depth: 1 };
  return f.children.reduce((acc, k) => {
    const s = walk(k);
    return { nodes: acc.nodes + s.nodes, depth: Math.max(acc.depth, s.depth + 1) };
  }, { nodes: 1, depth: 1 });
}

export type Validation = {
  fields: Partial<Record<'id' | 'from' | 'until' | 'rule', string>>;
  /** Input errors and privacy refusals, by block uid. */
  conds: Record<string, string>;
  /** Blocks refused only for being too narrow (FR-18), by uid. */
  narrow: Record<string, string>;
  stats: { nodes: number; depth: number };
  rule: RuleJson | null;
  draft: CampaignDraft | null;
  decoder: CampaignRejection | null;
  ok: boolean;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** All builder checks: fields, blocks, limits, portal minimum widths, then the upstream decoder (FR-19). */
export function validate(f: CampaignForm, merchantId: string, takenIds: readonly string[], now = Date.now()): Validation {
  const fields: Validation['fields'] = {};
  if (!f.id) fields.id = 'Enter a campaign name.';
  else if (!ID.test(f.id)) fields.id = 'Use only letters, numbers, dots, dashes, colons or underscores (no spaces), and start with a letter or number. For example: welcome-back-december.';
  else if (takenIds.includes(f.id)) fields.id = 'Another campaign already uses this name. Choose a different one.';
  const from = DATE.test(f.from) ? Date.parse(`${f.from}T00:00:00Z`) : Number.NaN;
  const until = DATE.test(f.until) ? Date.parse(`${f.until}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(from)) fields.from = 'Choose a start date.';
  if (Number.isNaN(until)) fields.until = 'Choose an end date.';
  if (!fields.from && !fields.until) {
    if (until <= from) fields.until = 'The end date must be after the start date.';
    else if (until - from > CAMPAIGN_LIMITS.maxValidityMillis) fields.until = `A campaign can run for at most ${CAMPAIGN_LIMITS.maxValidityMillis / DAY} days.`;
    else if (until <= now) fields.until = 'The end date is in the past.';
  }

  const conds: Record<string, string> = {};
  const narrow: Record<string, string> = {};
  const blocks = withPaths(f);
  for (const { cond } of blocks) {
    const e = inputError(cond);
    if (e) conds[cond.uid] = e;
  }
  const stats = ruleStats(f);
  if (!f.children.length) fields.rule = 'Add at least one condition.';
  else if (f.children.length > CAMPAIGN_LIMITS.maxChildren) fields.rule = `Use at most ${CAMPAIGN_LIMITS.maxChildren} conditions at the top level.`;
  else if (stats.nodes > CAMPAIGN_LIMITS.maxNodes) fields.rule = `This rule uses ${stats.nodes} building blocks; the limit is ${CAMPAIGN_LIMITS.maxNodes}. Simplify the rule.`;
  else if (stats.depth > CAMPAIGN_LIMITS.maxDepth) fields.rule = `Groups can go at most ${CAMPAIGN_LIMITS.maxDepth} levels deep. Simplify the rule.`;

  const rule = toRule(f);
  if (rule) {
    for (const issue of privacyIssues(rule)) {
      const block = blocks.find((b) => b.path === issue.path);
      if (block) {
        // Explain why, then say how to fix it (a contrastive, actionable explanation).
        const fix = narrowFix(block.cond);
        const message = fix ? `${issue.message} ${fix}` : issue.message;
        conds[block.cond.uid] = message;
        narrow[block.cond.uid] = message;
      } else fields.rule = issue.message;
    }
  }

  let draft: CampaignDraft | null = null;
  let decoder: CampaignRejection | null = null;
  const clean = !Object.keys(fields).length && !Object.keys(conds).length;
  if (rule && clean) {
    draft = { id: f.id, merchantId, validFrom: `${f.from}T00:00:00Z`, validUntil: `${f.until}T00:00:00Z`, rule };
    const decoded = decodeDraft(draft);
    if (decoded.kind === 'rejected') {
      decoder = decoded.reason;
      fields.rule = `The OX app wouldn’t accept this rule, so it can’t be saved. Try a simpler rule, or contact OX support (reference: ${decoded.reason}).`;
    }
  }
  return { fields, conds, narrow, stats, rule, draft, decoder, ok: clean && decoder === null && draft !== null };
}

/** A concrete way to widen a block refused as too narrow, so the merchant knows what would be accepted. */
function narrowFix(c: Cond): string | null {
  if (c.type === 'eventCount' && c.cmp === 'between') {
    const a = Number(c.a);
    const b = Math.min(CAMPAIGN_LIMITS.maxEventCount, a + PRIVACY_MINIMUMS.eventCountSpan);
    return b - a >= PRIVACY_MINIMUMS.eventCountSpan ? `For example, try between ${a} and ${b} purchases, or “at least ${a}”.` : `For example, try “at least ${a}”.`;
  }
  if (c.type === 'daysSince' && c.cmp === 'between') {
    const a = Number(c.a);
    return `For example, try between ${a} and ${a + PRIVACY_MINIMUMS.daySpan} days, or “at least ${a} days”.`;
  }
  if (c.type === 'daysSince' && c.cmp === 'atMost') return `For example, try “at most ${PRIVACY_MINIMUMS.minMaxDays} days ago”.`;
  return null;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The phone-side meaning of one block, for the live preview. */
export const describeCond = (c: Cond): string | null => {
  const r = condRule(c);
  return r ? capital(describeRule(r)) : null;
};

/** One line for the campaign list (FR-16). */
export const ruleSummary = (rule: RuleJson) => `Eligible when ${describeRule(rule)}.`;
