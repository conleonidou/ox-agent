import { NEGATIVE_EVENT_SEVERITIES, type IntelligenceEntry, type RelationshipState } from '../model';
import { checkEvidence } from './evidence';
import type { AgentMessage, AgentMessageDraft, AgentMessageKind } from './message';

/**
 * Deterministic decisions about what the agent says and when, ported from the Kotlin reference
 * (domain:agent, AgentComposer). A model may only rephrase an answer this composer has already
 * grounded; it never decides to speak or what to conclude.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const NUDGE_SPACING_MS = DAY_MS;
export const DIGEST_SPACING_MS = 7 * DAY_MS;
export const DIGEST_MAX_MERCHANTS = 5;
export const MAX_QUESTION = 500;

const DIGEST_ORDER: readonly RelationshipState[] = ['AT_RISK', 'LAPSED', 'RETURNED', 'REGULAR', 'OCCASIONAL', 'NEW', 'DORMANT'];
const severityRank = (s: (typeof NEGATIVE_EVENT_SEVERITIES)[number]) => NEGATIVE_EVENT_SEVERITIES.indexOf(s);

/** Kotlin String.compareTo: UTF-16 code unit order, not locale order. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Proactive messages due at `now`: at most one nudge, and a digest when one is due. */
export function proactive(
  entries: readonly IntelligenceEntry[],
  history: readonly AgentMessage[],
  sample: boolean,
  now: number,
): AgentMessageDraft[] {
  const reliable = entries.filter((e) => checkEvidence(e, sample) === null);
  const nudgeDraft = nudge(reliable, history, now);
  return [...(nudgeDraft === null ? [] : [nudgeDraft]), ...digest(reliable, history, now)];
}

function nudge(reliable: readonly IntelligenceEntry[], history: readonly AgentMessage[], now: number): AgentMessageDraft | null {
  if (recent(history, 'NUDGE', now, NUDGE_SPACING_MS)) return null;
  const topics = new Set(history.flatMap((m) => (m.topic === null ? [] : [m.topic])));
  const [entry] = reliable
    .filter((e) => {
      const n = e.negativeEvent;
      return n !== null && n.merchantId === e.merchant.id && severityRank(n.severity) >= severityRank('MEDIUM') && !topics.has(`nudge:${n.id}`);
    })
    .sort(
      (a, b) =>
        severityRank(b.negativeEvent!.severity) - severityRank(a.negativeEvent!.severity) ||
        a.negativeEvent!.expectedAtMillis - b.negativeEvent!.expectedAtMillis ||
        compare(a.merchant.id, b.merchant.id),
    );
  if (entry === undefined) return null;
  const negative = entry.negativeEvent!;
  // Kotlin roundToLong: half rounds up, like Math.round.
  const usual = Math.round(negative.expectedIntervalHours / 24);
  const cadence = usual >= 1 ? ` You usually buy there about every ${usual} days.` : '';
  return {
    role: 'AGENT',
    kind: 'NUDGE',
    text: `It's been ${daysSince(entry, now)} days since your last ${entry.merchant.displayName} purchase.${cadence}`,
    merchantId: entry.merchant.id,
    evidence: [...new Set([...entry.relationship.observationIds, ...negative.observationIds])],
    topic: `nudge:${negative.id}`,
  };
}

function digest(reliable: readonly IntelligenceEntry[], history: readonly AgentMessage[], now: number): AgentMessageDraft[] {
  if (reliable.length === 0 || recent(history, 'DIGEST', now, DIGEST_SPACING_MS)) return [];
  const key = `digest:${new Date(now).toISOString().slice(0, 10)}`;
  const chosen = [...reliable]
    .sort(
      (a, b) =>
        DIGEST_ORDER.indexOf(a.relationship.state) - DIGEST_ORDER.indexOf(b.relationship.state) ||
        compare(a.merchant.displayName, b.merchant.displayName) ||
        compare(a.merchant.id, b.merchant.id),
    )
    .slice(0, DIGEST_MAX_MERCHANTS);
  const routines = chosen.length === 1 ? 'routine' : 'routines';
  return [
    { role: 'AGENT', kind: 'DIGEST', text: `Your weekly summary: ${chosen.length} ${routines} I'm following.`, topic: key },
    ...chosen.map(
      (e): AgentMessageDraft => ({
        role: 'AGENT',
        kind: 'DIGEST',
        text: `${e.merchant.displayName}: ${label(e.relationship.state)}, ${e.relationship.features.eventCount30d} purchases in the last 30 days.`,
        merchantId: e.merchant.id,
        evidence: e.relationship.observationIds,
        topic: `${key}:${e.merchant.id}`,
      }),
    ),
  ];
}

/** How a question will be answered; resolved before any model is involved. */
export type AnswerPlan = { kind: 'about'; entry: IntelligenceEntry } | { kind: 'reply'; draft: AgentMessageDraft };

export function plan(question: string, entries: readonly IntelligenceEntry[], sample: boolean): AnswerPlan {
  const matches = match(question, entries);
  if (matches.length !== 1) {
    const text =
      entries.length === 0
        ? "I'm not following any purchase routines yet."
        : matches.length === 0
          ? 'Which merchant do you mean? Use its name as it appears in your timeline.'
          : 'That matches more than one merchant. Use the full name, please.';
    return { kind: 'reply', draft: { role: 'AGENT', kind: 'ANSWER', text } };
  }
  const entry = matches[0]!;
  if (checkEvidence(entry, sample) !== null) {
    return {
      kind: 'reply',
      draft: {
        role: 'AGENT',
        kind: 'ANSWER',
        text: `I don't have enough reliable evidence about ${entry.merchant.displayName} yet.`,
        merchantId: entry.merchant.id,
        evidence: entry.relationship.observationIds,
      },
    };
  }
  return { kind: 'about', entry };
}

/** The grounded answer; `phrased` is a validated model rewording of these same facts. */
export function answer(entry: IntelligenceEntry, now: number, phrased: string | null): AgentMessageDraft {
  const f = entry.relationship.features;
  const deterministic =
    `${entry.merchant.displayName}: ${label(entry.relationship.state)}. ` +
    `${f.eventCount30d} purchases in the last 30 days, ${f.eventCount90d} in 90 and ` +
    `${f.eventCount365d} in 365. Last purchase ${daysSince(entry, now)} days ago.`;
  return {
    role: 'AGENT',
    kind: 'ANSWER',
    text: phrased ?? deterministic,
    merchantId: entry.merchant.id,
    evidence: entry.relationship.observationIds,
    modelPhrased: phrased !== null,
  };
}

const WORD = /[^\p{L}\p{N}]+/u;

/**
 * Full display-name mentions win, keeping only the most specific ("Coffee Lab Annex" over
 * "Coffee Lab"). Otherwise every significant word (4+ letters) of a name must appear.
 */
function match(question: string, entries: readonly IntelligenceEntry[]): IntelligenceEntry[] {
  const text = question.toLowerCase();
  const name = (e: IntelligenceEntry) => e.merchant.displayName.toLowerCase();
  const full = entries.filter((e) => text.includes(name(e)));
  if (full.length > 0) {
    return full.filter((e) => !full.some((o) => name(o) !== name(e) && name(o).includes(name(e))));
  }
  const words = new Set(text.split(WORD));
  return entries.filter((e) => {
    const significant = name(e)
      .split(WORD)
      .filter((w) => w.length >= 4);
    return significant.length > 0 && significant.every((w) => words.has(w));
  });
}

function recent(history: readonly AgentMessage[], kind: AgentMessageKind, now: number, gapMs: number): boolean {
  return history.some((m) => m.kind === kind && m.role === 'AGENT' && m.createdAtMillis > now - gapMs);
}

/** Whole days since the last purchase, truncated like Duration.toDays() and never negative. */
function daysSince(entry: IntelligenceEntry, now: number): number {
  return Math.max(0, Math.trunc((now - entry.relationship.lastSeenAtMillis) / DAY_MS));
}

const label = (state: RelationshipState) => state.toLowerCase().replace(/_/g, ' ');
