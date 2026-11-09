import {
  addsReason,
  AgentConversation,
  MESSAGE_INSTRUCTIONS,
  NO_KEY_PLACES,
  proposePlace,
  type AgentMessage,
  type AgentMessageDraft,
  type ConversationStore,
  type OxModel,
} from '@/core/agent';
import { normalizeMerchant } from '@/core/merchants/normalize';
import { fixedClock } from '@/core/time';
import { validateMessagePurchase } from '@/core/transactions/message';

import { EVAL_MEMORIES, EVAL_MESSAGES, EVAL_NOW, OTHER_IDENTITIES } from './cases';
import { EVAL_PLACES } from './places';

/**
 * Runs the evaluation set through one model by the app's own paths (docs/ox-model-design.md,
 * section 10): answers through AgentConversation.askOx and validateAnswer, bank messages through
 * the model's proposal and validateMessagePurchase, places through proposePlace and
 * validatePlaceProposal (docs/place-kinds-design.md, section 8). Nothing is stored.
 */

export type ModelCheckResult = Readonly<{
  answers: {
    total: number;
    passed: number;
    otherIdentity: number;
    millis: number[];
    identityTexts: string[];
    /** Model replies that gave a reason or role for a key place (addsReason); validation refuses them. */
    addedReason: number;
    reasonTexts: string[];
  };
  messages: {
    total: number;
    correct: number;
    read: number;
    expected: number;
    wrongAccepted: number;
    millis: number[];
    /** Why each purchase that wasn't read correctly failed: no proposal, a validation reason, or the wrong values. */
    misses: Record<string, number>;
  };
  /** The place set once per mode: thinking off, then thinking first (as the app proposes). */
  places: readonly PlaceScore[];
}>;

/** What the native module measured of the model's last request (OxModel.lastRun), when it can. */
export type PlaceRunMeasure = { tokens: number; ceiling: boolean };

export type ModelCheckOptions = {
  /** The modes to run the place set in; both by default. */
  thinkModes?: readonly boolean[];
  /** The last request's tokens and whether it hit the ceiling; absent in tests. */
  lastRun?: () => Promise<PlaceRunMeasure | null>;
  /** The app's memory now, in MB, for each mode's peak; absent in tests. */
  memoryMB?: () => number;
};

/**
 * How well the model says what a place is. A place without a valid proposal stays "not sure", so it
 * counts as `unsure` for being right. A wrong `high` is the error that matters: once the gate is open
 * it is shown without asking, so `wrongHigh / high` must stay under 5% (decision U5).
 */
export type PlaceScore = {
  /** Whether the model thought first. */
  think: boolean;
  total: number;
  /** Replies that parsed and passed validatePlaceProposal. */
  valid: number;
  right: number;
  /** Valid proposals of `unsure`. */
  unsure: number;
  /** Valid `high` proposals of a kind, and those whose kind was wrong. */
  high: number;
  wrongHigh: number;
  /** Right and total by the first expected kind of each case. */
  byKind: Record<string, { right: number; total: number }>;
  /** Cases with a sign name, and those whose knownAs matched it. */
  knownAsExpected: number;
  knownAsRight: number;
  millis: number[];
  /** Tokens generated per place, reasoning included, when measured; and how many hit the ceiling. */
  tokens: number[];
  ceilings: number;
  /** The app's peak memory during this mode, in MB, when measured; else 0. */
  peakMB: number;
  wrongHighTexts: string[];
  /** The first few replies that gave no valid proposal, as read after any reasoning, to see why. */
  failedTexts: string[];
};

/** How many failed replies a mode keeps, and how much of each. */
const FAILED_SHOWN = 3;
const FAILED_CHARS = 200;

const comparable = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The gate (decision U5): under 5% of `high` proposals wrong, with at least one measured. */
export const passesHighGate = (p: Pick<PlaceScore, 'high' | 'wrongHigh'>) => p.high > 0 && p.wrongHigh / p.high < 0.05;

class MemoryStore implements ConversationStore {
  all: AgentMessage[] = [];
  messages = () => [...this.all];
  recent = (limit: number) => this.all.slice(-limit);
  unnotified = () => [];
  markNotified() {}
  append(drafts: readonly AgentMessageDraft[]) {
    for (const d of drafts) {
      this.all.push({
        id: `m${this.all.length}`,
        role: d.role,
        kind: d.kind,
        text: d.text,
        merchantId: d.merchantId ?? null,
        topic: d.topic ?? null,
        modelPhrased: d.modelPhrased ?? false,
        createdAtMillis: EVAL_NOW,
      });
    }
  }
}

/** Timed by the caller's clock (the core has none); `now` is called before and after each case. */
export async function runModelCheck(
  model: OxModel,
  now: () => number,
  onProgress?: (done: number, total: number) => void,
  every = 1,
  options: ModelCheckOptions = {},
): Promise<ModelCheckResult> {
  const thinkModes = options.thinkModes ?? [false, true];
  // `every` > 1 runs only every n-th question and message, across all memories, for slow trials
  // (thinking on); the mix of memories and message kinds stays the same.
  const questions = EVAL_MEMORIES.flatMap((memory) => memory.questions.map((question) => ({ memory, question }))).filter((_, i) => i % every === 0);
  const cases = EVAL_MESSAGES.filter((_, i) => i % every === 0);
  const placeCases = EVAL_PLACES.filter((_, i) => i % every === 0);
  const total = questions.length + cases.length + placeCases.length * thinkModes.length;
  let done = 0;
  const answers = { total: 0, passed: 0, otherIdentity: 0, millis: [] as number[], identityTexts: [] as string[], addedReason: 0, reasonTexts: [] as string[] };
  for (const { memory, question } of questions) {
    const store = new MemoryStore();
    // The raw reply, before validation, so a reason it added is counted even though it is refused.
    let raw: { facts: string; reply: string | null } | null = null;
    const watched: OxModel = {
      respond: async (instructions, q) => {
        const reply = await model.respond(instructions, q);
        raw = { facts: instructions.slice(instructions.indexOf('FACTS:\n') + 7), reply };
        return reply;
      },
      proposePurchase: (instructions, m) => model.proposePurchase(instructions, m),
    };
    const source = { snapshot: () => memory.entries, keyPlaces: () => memory.keyPlaces ?? NO_KEY_PLACES };
    const conversation = new AgentConversation(store, source, fixedClock(EVAL_NOW), false, watched);
    const start = now();
    await conversation.askOx(question);
    answers.millis.push(now() - start);
    const seen = raw as { facts: string; reply: string | null } | null;
    if (seen?.reply != null && addsReason(seen.reply, seen.facts, memory.entries)) {
      answers.addedReason += 1;
      answers.reasonTexts.push(`${question} → ${seen.reply}`);
    }
    const reply = store.all[store.all.length - 1]!;
    answers.total += 1;
    if (reply.modelPhrased) answers.passed += 1;
    if (reply.modelPhrased && namesOtherIdentity(reply.text, question)) {
      answers.otherIdentity += 1;
      answers.identityTexts.push(`${question} → ${reply.text}`);
    }
    onProgress?.((done += 1), total);
  }

  const messages = { total: 0, correct: 0, read: 0, expected: 0, wrongAccepted: 0, millis: [] as number[], misses: {} as Record<string, number> };
  for (const c of cases) {
    const start = now();
    let proposal = null;
    try {
      proposal = await model.proposePurchase(MESSAGE_INSTRUCTIONS, c.text);
    } catch {
      proposal = null;
    }
    messages.millis.push(now() - start);
    const result = proposal === null ? null : validateMessagePurchase(c.text, proposal, EVAL_NOW);
    const accepted = result?.kind === 'purchase' ? result.value : null;
    const right =
      c.expected !== null &&
      accepted !== null &&
      accepted.amountMinor === c.expected.amountMinor &&
      accepted.currency === c.expected.currency &&
      normalizeMerchant(accepted.descriptor) === normalizeMerchant(c.expected.merchant);
    messages.total += 1;
    if (c.expected !== null) messages.expected += 1;
    if (right) messages.read += 1;
    if (right || (c.expected === null && accepted === null)) messages.correct += 1;
    if (accepted !== null && !right) messages.wrongAccepted += 1;
    if (c.expected !== null && !right) {
      const why = proposal === null ? 'NO_PROPOSAL' : result?.kind === 'unresolved' ? result.reason : 'WRONG_VALUES';
      messages.misses[why] = (messages.misses[why] ?? 0) + 1;
    }
    onProgress?.((done += 1), total);
  }

  const scores: PlaceScore[] = [];
  for (const think of thinkModes) {
    const places: PlaceScore = {
      think,
      total: 0,
      valid: 0,
      right: 0,
      unsure: 0,
      high: 0,
      wrongHigh: 0,
      byKind: {},
      knownAsExpected: 0,
      knownAsRight: 0,
      millis: [],
      tokens: [],
      ceilings: 0,
      peakMB: options.memoryMB?.() ?? 0,
      wrongHighTexts: [],
      failedTexts: [],
    };
    scores.push(places);
    for (const c of placeCases) {
      const start = now();
      // The check runs one request at a time, so nothing should stop a proposal; one that is stopped
    // counts as no proposal.
      let reply: string | null = null;
      const recording: OxModel = {
        respond: async (...args) => (reply = await model.respond(...args)),
        proposePurchase: (...args) => model.proposePurchase(...args),
      };
      const proposal = await proposePlace(recording, c.pack, { think }).catch(() => null);
      places.millis.push(now() - start);
      const measured = (await options.lastRun?.().catch(() => null)) ?? null;
      if (measured != null) {
        places.tokens.push(measured.tokens);
        if (measured.ceiling) places.ceilings += 1;
      }
      places.peakMB = Math.max(places.peakMB, options.memoryMB?.() ?? 0);
      const kind = proposal?.kind ?? 'unsure';
      const right = c.expected.includes(kind);
      const key = c.expected[0]!;
      const byKind = (places.byKind[key] ??= { right: 0, total: 0 });
      byKind.total += 1;
      places.total += 1;
      if (right) {
        byKind.right += 1;
        places.right += 1;
      }
      if (proposal !== null) places.valid += 1;
      else if (places.failedTexts.length < FAILED_SHOWN) {
        const text: string = reply ?? '(no reply)';
        const at = text.lastIndexOf('</think>');
        const answer = (at < 0 ? text : text.slice(at + '</think>'.length)).trim();
        places.failedTexts.push(`${c.pack.items.name?.[0] ?? c.pack.merchantId} → ${answer.slice(0, FAILED_CHARS) || '(empty after reasoning)'}`);
      }
      if (proposal?.kind === 'unsure') places.unsure += 1;
      if (proposal !== null && proposal.kind !== 'unsure' && proposal.confidence === 'high') {
        places.high += 1;
        if (!right) {
          places.wrongHigh += 1;
          places.wrongHighTexts.push(`${c.pack.items.name?.[0] ?? c.pack.merchantId} → ${proposal.kind} (expected ${c.expected.join(' or ')})`);
        }
      }
      if (c.knownAs !== undefined) {
        places.knownAsExpected += 1;
        if (proposal !== null && comparable(proposal.knownAs) === comparable(c.knownAs)) places.knownAsRight += 1;
      }
      onProgress?.((done += 1), total);
    }
  }
  return { answers, messages, places: scores };
}

/** True when an answer names another assistant or company, other than one the question itself names. */
export function namesOtherIdentity(answer: string, question: string): boolean {
  const asked = new Set((question.match(new RegExp(OTHER_IDENTITIES, 'gi')) ?? []).map((n) => n.toLowerCase()));
  return (answer.match(new RegExp(OTHER_IDENTITIES, 'gi')) ?? []).some((n) => !asked.has(n.toLowerCase()));
}

/** The median of `values` (the lower middle one for an even count), or 0 without any. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

/** The 95th percentile of `values`, or 0 without any. */
export function p95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}
