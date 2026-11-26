import { CODE_PLACEHOLDER } from '../redemption';
import { wireInstant } from '../payloads';
import type { CampaignDraft, RuleJson } from './builder';

/**
 * Ready-made campaigns in plain merchant language (usability redesign item 4, decision B10).
 * Every template, for every allowed choice, produces a rule that the upstream decoder accepts and
 * that passes the portal's privacy minimums (packages/shared/test/templates.test.ts proves it).
 * Merchants pick a template and answer one or two questions; they never see the rule JSON.
 */

export type TemplateOption = Readonly<{ value: string; label: string }>;
export type TemplateParam = Readonly<{ key: string; question: string; options: readonly TemplateOption[]; defaultValue: string }>;

export type CampaignTemplate = Readonly<{
  id: string;
  title: string;
  /** One or two sentences: who gets it, in words a shop owner would use. */
  description: string;
  /** Suggested offer template for this campaign (OFFER_TEMPLATES id). */
  suggestedOffer: string;
  params: readonly TemplateParam[];
  rule: (choices: Readonly<Record<string, string>>) => RuleJson;
}>;

/** How long a campaign runs. Upstream allows at most 366 days. */
export const CAMPAIGN_DURATIONS: readonly TemplateOption[] = [
  { value: '30', label: '1 month' },
  { value: '90', label: '3 months' },
  { value: '180', label: '6 months' },
  { value: '365', label: '1 year' },
];

const n = (v: string | undefined, fallback: number) => {
  const x = Number(v);
  return Number.isInteger(x) ? x : fallback;
};

export const CAMPAIGN_TEMPLATES: readonly CampaignTemplate[] = [
  {
    id: 'welcome-new-regular',
    title: 'Welcome a new regular',
    description: 'For newer customers who have started coming in often. A good moment to say thanks and make them feel at home.',
    suggestedOffer: 'thank-you-treat',
    params: [
      {
        key: 'visits',
        question: 'How many visits in the last month makes someone a new regular?',
        options: [
          { value: '2', label: '2 or more' },
          { value: '3', label: '3 or more' },
          { value: '4', label: '4 or more' },
        ],
        defaultValue: '3',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['NEW', 'OCCASIONAL', 'REGULAR'] }, { eventCount: { window: 'D30', min: n(c.visits, 3) } }] }),
  },
  {
    id: 'win-back',
    title: 'Win back someone you haven’t seen in a while',
    description: 'For customers who used to come in but haven’t for some time. Invite them back with something small.',
    suggestedOffer: 'we-miss-you',
    params: [
      {
        key: 'days',
        question: 'How long since their last visit?',
        options: [
          { value: '30', label: 'A month or more' },
          { value: '45', label: 'Six weeks or more' },
          { value: '60', label: 'Two months or more' },
          { value: '90', label: 'Three months or more' },
        ],
        defaultValue: '30',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['AT_RISK', 'LAPSED'] }, { daysSinceLastPurchase: { min: n(c.days, 30) } }] }),
  },
  {
    id: 'thank-loyal',
    title: 'Thank your most loyal customers',
    description: 'For your regulars who come in most often. A thank-you that rewards loyalty.',
    suggestedOffer: 'thank-you-treat',
    params: [
      {
        key: 'visits',
        question: 'How many visits in the last three months?',
        options: [
          { value: '8', label: '8 or more' },
          { value: '12', label: '12 or more' },
          { value: '20', label: '20 or more' },
        ],
        defaultValue: '12',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['REGULAR'] }, { eventCount: { window: 'D90', min: n(c.visits, 12) } }] }),
  },
  {
    id: 'missed-usual-visit',
    title: 'Check in when a regular misses their usual visit',
    description: 'For regulars whose usual pattern has slipped. A friendly nudge before they drift away.',
    suggestedOffer: 'we-miss-you',
    params: [
      {
        key: 'severity',
        question: 'How clear should the change be?',
        options: [
          { value: 'MEDIUM', label: 'A noticeable change' },
          { value: 'HIGH', label: 'Only a clear change' },
        ],
        defaultValue: 'MEDIUM',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['REGULAR', 'AT_RISK'] }, { negativeEventAtLeast: c.severity === 'HIGH' ? 'HIGH' : 'MEDIUM' }] }),
  },
  {
    id: 'welcome-back',
    title: 'Welcome back someone who has returned',
    description: 'For customers who stayed away for a while and have just started coming back.',
    suggestedOffer: 'welcome-back',
    params: [
      {
        key: 'within',
        question: 'How soon after they come back?',
        options: [
          { value: '7', label: 'Within a week' },
          { value: '14', label: 'Within two weeks' },
          { value: '30', label: 'Within a month' },
        ],
        defaultValue: '14',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['RETURNED'] }, { daysSinceLastPurchase: { max: n(c.within, 14) } }] }),
  },
  {
    id: 'long-time-no-see',
    title: 'Reach customers you haven’t seen for a long time',
    description: 'For customers who used to visit but have been away for months.',
    suggestedOffer: 'we-miss-you',
    params: [
      {
        key: 'months',
        question: 'Away for how long?',
        options: [
          { value: '3', label: 'Three months or more' },
          { value: '6', label: 'Six months or more' },
        ],
        defaultValue: '3',
      },
    ],
    rule: (c) => ({ all: [{ stateIn: ['LAPSED', 'DORMANT'] }, { daysSinceLastPurchase: { min: c.months === '6' ? 180 : 90, max: 730 } }] }),
  },
];

export const campaignTemplate = (id: string) => CAMPAIGN_TEMPLATES.find((t) => t.id === id) ?? null;

/** Every allowed combination of answers for a template (used by tests and the UI's defaults). */
export function templateChoices(t: CampaignTemplate): Record<string, string>[] {
  return t.params.reduce<Record<string, string>[]>((acc, p) => acc.flatMap((c) => p.options.map((o) => ({ ...c, [p.key]: o.value }))), [{}]);
}

const DAY = 86_400_000;

/**
 * A draft from a template. Unknown choices fall back to the default. `startMillis` is the
 * scheduled start (the campaign's `validFrom`); it runs for `durationDays` (at most 366).
 */
export function draftFromTemplate(
  t: CampaignTemplate,
  input: { id: string; merchantId: string; choices: Readonly<Record<string, string>>; startMillis: number; durationDays: number },
): CampaignDraft {
  const choices: Record<string, string> = {};
  for (const p of t.params) {
    const v = input.choices[p.key];
    choices[p.key] = p.options.some((o) => o.value === v) ? v! : p.defaultValue;
  }
  const days = Math.min(366, Math.max(1, Math.floor(input.durationDays)));
  const start = Math.floor(input.startMillis / 1000) * 1000;
  return { id: input.id, merchantId: input.merchantId, validFrom: wireInstant(start), validUntil: wireInstant(start + days * DAY), rule: t.rule(choices) };
}

// ---- Offer templates --------------------------------------------------------------------------

/**
 * Offer wording to start from. Placeholders: `{business}` (display name), `{expiry}` (a date the
 * browser formats) and `{code}` (the redemption code). Templates never imply the business knows
 * when or what the customer bought (offer checks warn about that).
 */
export type OfferTemplate = Readonly<{ id: string; label: string; title: string; body: string }>;

export const OFFER_TEMPLATES: readonly OfferTemplate[] = [
  {
    id: 'thank-you-treat',
    label: 'A thank-you treat',
    title: 'A treat from {business}',
    body: 'Thank you for being part of {business}. Your next drink is on us. Show code {code} at the counter before {expiry}.',
  },
  {
    id: 'we-miss-you',
    label: 'We’d love to see you again',
    title: 'Come back to {business}',
    body: 'It would be lovely to see you again. Enjoy 20% off your next order with code {code}, valid until {expiry}.',
  },
  {
    id: 'welcome-back',
    label: 'Welcome back',
    title: 'Welcome back to {business}',
    body: 'Good to have you back. Here is a little something: a free pastry with any drink. Show code {code} by {expiry}.',
  },
  {
    id: 'two-for-one',
    label: 'Bring a friend',
    title: 'Bring a friend to {business}',
    body: 'Two drinks for the price of one when you come in with a friend. Show code {code} at the counter, valid until {expiry}.',
  },
  {
    id: 'plain-discount',
    label: 'Simple discount',
    title: '10% off at {business}',
    body: 'Enjoy 10% off your next visit. Show code {code} at the counter before {expiry}.',
  },
];

export const offerTemplate = (id: string) => OFFER_TEMPLATES.find((t) => t.id === id) ?? null;

/**
 * Fills placeholders. Leave `code` undefined to keep `{code}` in place: that is the copy of the
 * text the portal API stores (it never stores the code itself).
 */
export function fillOfferTemplate(text: string, values: { business: string; expiry: string; code?: string }): string {
  return text
    .split('{business}')
    .join(values.business)
    .split('{expiry}')
    .join(values.expiry)
    .split(CODE_PLACEHOLDER)
    .join(values.code ?? CODE_PLACEHOLDER);
}
