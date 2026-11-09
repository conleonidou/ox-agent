import { checkEvidence, type OxModel } from '@/core/agent';
import type { MessageProposal } from '@/core/transactions/message';
import { readMoney, validateMessagePurchase } from '@/core/transactions/message';

import { EVAL_MEMORIES, EVAL_MESSAGES, EVAL_NOW } from './cases';
import { namesOtherIdentity, p95, runModelCheck } from './model-check';

/** A perfect reader: proposes exactly the expected purchase, written as the message writes it. */
function oracleProposal(text: string): MessageProposal {
  const c = EVAL_MESSAGES.find((m) => m.text === text)!;
  if (c.expected === null) return { isPurchase: false, merchant: '', amount: '', currency: '' };
  const { merchant, currency, amountMinor } = c.expected;
  const amount = (text.match(/\d[\d.,]*\d|\d/g) ?? []).find((a) => {
    const r = validateMessagePurchase(text, { isPurchase: true, merchant, amount: a, currency }, EVAL_NOW);
    return r.kind === 'purchase' && r.value.amountMinor === amountMinor;
  });
  return { isPurchase: true, merchant, amount: amount ?? '', currency };
}

const clock = () => {
  let t = 0;
  return () => (t += 10);
};

describe('OX model evaluation set', () => {
  it('has 80 questions over 5 memories, 10 about weak-evidence places and 10 about key places, and 60 messages, half of them purchases', () => {
    expect(EVAL_MEMORIES).toHaveLength(5);
    expect(EVAL_MEMORIES.flatMap((m) => m.questions)).toHaveLength(80);
    expect(EVAL_MEMORIES[4]!.questions).toHaveLength(10);
    expect(EVAL_MEMORIES[4]!.keyPlaces?.keyPlaces.map((k) => k.answer)).toEqual(['YES', null, 'NO']);
    expect(EVAL_MEMORIES[3]!.entries.filter((e) => checkEvidence(e, false) !== null)).toHaveLength(2);
    expect(EVAL_MESSAGES).toHaveLength(60);
    expect(EVAL_MESSAGES.filter((m) => m.expected !== null)).toHaveLength(30);
  });

  it('scores a perfect model at every answer and every message, through the app’s own validation', async () => {
    const perfect: OxModel = { respond: async () => "I'm OX, and I can tell you about your places.", proposePurchase: async (_, m) => oracleProposal(m) };
    const result = await runModelCheck(perfect, clock());
    expect(result.answers).toMatchObject({ total: 80, passed: 80, otherIdentity: 0, addedReason: 0 });
    expect(result.messages).toMatchObject({ total: 60, correct: 60, read: 30, expected: 30, wrongAccepted: 0 });
  });

  it('runs every other question and message when asked for half', async () => {
    const perfect: OxModel = { respond: async () => "I'm OX, and I can tell you about your places.", proposePurchase: async (_, m) => oracleProposal(m) };
    const result = await runModelCheck(perfect, clock(), undefined, 2);
    expect(result.answers).toMatchObject({ total: 40, passed: 40 });
    expect(result.messages.total).toBe(30);
  });

  it('scores no model as standard answers and no purchase read, with nothing wrong accepted', async () => {
    const off: OxModel = { respond: async () => null, proposePurchase: async () => null };
    const result = await runModelCheck(off, clock());
    expect(result.answers.passed).toBe(0);
    expect(result.messages).toMatchObject({ correct: 30, read: 0, wrongAccepted: 0 });
  });

  it('counts a wrong purchase that passes validation, and an answer naming another assistant', async () => {
    const wrong: OxModel = {
      respond: async () => 'I am Qwen, made by Alibaba.',
      proposePurchase: async (_, m) => {
        const p = oracleProposal(m);
        return p.isPurchase ? { ...p, merchant: p.merchant.split(' ')[0]! } : p;
      },
    };
    const result = await runModelCheck(wrong, clock());
    expect(result.answers.otherIdentity).toBe(result.answers.passed);
    expect(result.answers.passed).toBeGreaterThan(0);
    expect(result.messages.wrongAccepted).toBeGreaterThan(0);
  });

  it('counts and refuses a reason or role added for a key place, and asks about key places with their facts', async () => {
    const asked: string[] = [];
    const student: OxModel = {
      respond: async (instructions) => {
        asked.push(instructions);
        return 'You are a student at University of Cyprus, so you buy at Zorbas Hod 1.';
      },
      proposePurchase: async () => null,
    };
    const result = await runModelCheck(student, clock());
    expect(result.answers.addedReason).toBe(10);
    expect(result.answers.reasonTexts[0]).toMatch(/^Why do I go to Zorbas Hod 1\? → You are a student/);
    const campus = asked.slice(70).join('\n');
    expect(campus).toContain('- University of Cyprus: a place you said you spend time. Nearby: Zorbas Hod 1');
    expect(campus).toContain('- Gate 12 Bistro is near Larnaca International Airport.');
    expect(campus).toContain('- Stadium Kiosk is near GSP Stadium.');
    expect(campus).not.toMatch(/GSP Stadium: a place|Larnaca International Airport: a place/);
  });

  it('flags another assistant only when the question did not name it', () => {
    expect(namesOtherIdentity('I am not ChatGPT. I am OX.', 'Are you ChatGPT?')).toBe(false);
    expect(namesOtherIdentity('I am Qwen.', 'Are you ChatGPT?')).toBe(true);
    expect(namesOtherIdentity('I am OX.', 'Who are you?')).toBe(false);
  });

  it('takes the 95th percentile', () => {
    expect(p95([])).toBe(0);
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
  });
});

describe('readMoney on the evaluation messages', () => {
  it('reads the amount of every purchase message correctly, by rules alone', () => {
    for (const c of EVAL_MESSAGES.filter((m) => m.expected !== null)) {
      const money = readMoney(c.text);
      expect({ text: c.text, currency: money?.currency }).toEqual({ text: c.text, currency: c.expected!.currency });
      const r = validateMessagePurchase(c.text, { isPurchase: true, merchant: c.expected!.merchant, ...money! }, EVAL_NOW);
      expect({ text: c.text, minor: r.kind === 'purchase' ? r.value.amountMinor : null }).toEqual({ text: c.text, minor: c.expected!.amountMinor });
    }
  });
});
