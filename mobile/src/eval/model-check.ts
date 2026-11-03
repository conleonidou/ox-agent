import { AgentConversation, MESSAGE_INSTRUCTIONS, type AgentMessage, type AgentMessageDraft, type ConversationStore, type OxModel } from '@/core/agent';
import { normalizeMerchant } from '@/core/merchants/normalize';
import { fixedClock } from '@/core/time';
import { validateMessagePurchase } from '@/core/transactions/message';

import { EVAL_MEMORIES, EVAL_MESSAGES, EVAL_NOW, OTHER_IDENTITIES } from './cases';

/**
 * Runs the evaluation set through one model by the app's own paths (docs/ox-model-design.md,
 * section 10): answers through AgentConversation.askOx and validateAnswer, bank messages through
 * the model's proposal and validateMessagePurchase. Nothing is stored.
 */

export type ModelCheckResult = Readonly<{
  answers: { total: number; passed: number; otherIdentity: number; millis: number[]; identityTexts: string[] };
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
}>;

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
export async function runModelCheck(model: OxModel, now: () => number, onProgress?: (done: number, total: number) => void): Promise<ModelCheckResult> {
  const total = EVAL_MEMORIES.reduce((n, m) => n + m.questions.length, 0) + EVAL_MESSAGES.length;
  let done = 0;
  const answers = { total: 0, passed: 0, otherIdentity: 0, millis: [] as number[], identityTexts: [] as string[] };
  for (const memory of EVAL_MEMORIES) {
    for (const question of memory.questions) {
      const store = new MemoryStore();
      const conversation = new AgentConversation(store, { snapshot: () => memory.entries }, fixedClock(EVAL_NOW), false, model);
      const start = now();
      await conversation.askOx(question);
      answers.millis.push(now() - start);
      const reply = store.all[store.all.length - 1]!;
      answers.total += 1;
      if (reply.modelPhrased) answers.passed += 1;
      if (reply.modelPhrased && namesOtherIdentity(reply.text, question)) {
        answers.otherIdentity += 1;
        answers.identityTexts.push(`${question} → ${reply.text}`);
      }
      onProgress?.((done += 1), total);
    }
  }

  const messages = { total: 0, correct: 0, read: 0, expected: 0, wrongAccepted: 0, millis: [] as number[], misses: {} as Record<string, number> };
  for (const c of EVAL_MESSAGES) {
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
  return { answers, messages };
}

/** True when an answer names another assistant or company, other than one the question itself names. */
export function namesOtherIdentity(answer: string, question: string): boolean {
  const asked = new Set((question.match(new RegExp(OTHER_IDENTITIES, 'gi')) ?? []).map((n) => n.toLowerCase()));
  return (answer.match(new RegExp(OTHER_IDENTITIES, 'gi')) ?? []).some((n) => !asked.has(n.toLowerCase()));
}

/** The 95th percentile of `values`, or 0 without any. */
export function p95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}
