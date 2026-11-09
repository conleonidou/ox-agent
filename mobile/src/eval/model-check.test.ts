import { checkEvidence, ModelCancelledError, PLACE_INSTRUCTIONS, type OxModel } from '@/core/agent';
import type { MessageProposal } from '@/core/transactions/message';
import { readMoney, validateMessagePurchase } from '@/core/transactions/message';

import { EVAL_MEMORIES, EVAL_MESSAGES, EVAL_NOW } from './cases';
import { median, namesOtherIdentity, passesHighGate, p95, runModelCheck } from './model-check';
import { EVAL_PLACES } from './places';

/** A model that answers place questions with `place(prompt)` and everything else as before. */
const withPlaces = (base: OxModel, place: (prompt: string) => string | null): OxModel => ({
  respond: (instructions, prompt, options) => (instructions === PLACE_INSTRUCTIONS ? Promise.resolve(place(prompt)) : base.respond(instructions, prompt, options)),
  proposePurchase: base.proposePurchase,
});

const caseFor = (prompt: string) => EVAL_PLACES.find((c) => prompt === `PLACE:\n${c.pack.text}`)!;
const json = (kind: string, confidence: string, because: readonly string[], knownAs = '') => JSON.stringify({ kind, confidence, because, knownAs });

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

describe('the place evaluation set', () => {
  const answer: OxModel = { respond: async () => "I'm OX.", proposePurchase: async () => null };

  it('covers card codes, Greek names, one-offs, shopping streets and similar answers, with unique packs', () => {
    expect(EVAL_PLACES.length).toBeGreaterThanOrEqual(40);
    const names = EVAL_PLACES.map((c) => c.pack.items.name?.[0] ?? '');
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('Coral - Ps54');
    expect(EVAL_PLACES.find((c) => c.pack.items.name?.[0] === 'Coral - Ps54')).toMatchObject({ knownAs: 'Shell', pack: { items: { stays: ['47 min'] } } });
    expect(names.filter((name) => /\p{Script=Greek}/u.test(name)).length).toBeGreaterThanOrEqual(5);
    expect(EVAL_PLACES.filter((c) => c.pack.keys.includes('similar')).length).toBeGreaterThanOrEqual(3);
    expect(EVAL_PLACES.filter((c) => c.expected.length === 1 && c.expected[0] === 'unsure').length).toBeGreaterThanOrEqual(5);
    for (const c of EVAL_PLACES) expect(c.pack.text.split('\n')).toHaveLength(c.pack.keys.reduce((n, k) => n + c.pack.items[k]!.length, 0));
  });

  it('scores a perfect model at every place, with no wrong high, and opens the gate', async () => {
    const perfect = withPlaces(answer, (prompt) => {
      const c = caseFor(prompt);
      return json(c.expected[0]!, c.expected[0] === 'unsure' ? 'low' : 'high', c.expected[0] === 'unsure' ? [] : ['name'], c.knownAs);
    });
    const places = (await runModelCheck(perfect, clock())).places[1]!;
    expect(places).toMatchObject({ total: EVAL_PLACES.length, valid: EVAL_PLACES.length, right: EVAL_PLACES.length, wrongHigh: 0, knownAsRight: places.knownAsExpected });
    expect(places.knownAsExpected).toBe(2);
    expect(places.byKind.fuel).toEqual({ right: 6, total: 6 });
    expect(passesHighGate(places)).toBe(true);
  });

  it('counts every confident fuel guess that is wrong as a wrong high, and keeps the gate closed', async () => {
    const fuel = withPlaces(answer, () => json('fuel', 'high', ['name']));
    const places = (await runModelCheck(fuel, clock())).places[1]!;
    expect(places.high).toBe(EVAL_PLACES.length);
    expect(places.wrongHigh).toBe(EVAL_PLACES.filter((c) => !c.expected.includes('fuel')).length);
    expect(places.wrongHighTexts[0]).toMatch(/→ fuel \(expected /);
    expect(passesHighGate(places)).toBe(false);
  });

  it('counts a model that is always unsure as right only where unsure is, with no high at all', async () => {
    const unsure = withPlaces(answer, () => json('unsure', 'low', []));
    const places = (await runModelCheck(unsure, clock())).places[1]!;
    expect(places).toMatchObject({ unsure: EVAL_PLACES.length, high: 0, wrongHigh: 0, right: EVAL_PLACES.filter((c) => c.expected.includes('unsure')).length });
    expect(passesHighGate(places)).toBe(false);
  });

  it('treats replies that fail the checks as no proposal, which stays not sure', async () => {
    const bad = withPlaces(answer, () => json('fuel', 'high', ['landmark']));
    const places = (await runModelCheck(bad, clock())).places[1]!;
    expect(places.valid).toBe(EVAL_PLACES.filter((c) => c.pack.keys.includes('landmark')).length);
    expect(places.unsure).toBe(0);
  });

  it('counts a stopped proposal as no proposal', async () => {
    const stopped = withPlaces(answer, () => {
      throw new ModelCancelledError();
    });
    const places = (await runModelCheck(stopped, clock())).places[1]!;
    expect(places).toMatchObject({ total: EVAL_PLACES.length, valid: 0, high: 0 });
  });

  it('runs every other place when asked for half', async () => {
    const { places } = await runModelCheck(answer, clock(), undefined, 2);
    expect(places.map((p) => p.total)).toEqual([Math.ceil(EVAL_PLACES.length / 2), Math.ceil(EVAL_PLACES.length / 2)]);
  });

  it('runs the place set thinking off, then thinking first, with each mode’s tokens, ceilings and peak memory', async () => {
    const asked: (boolean | undefined)[] = [];
    let mb = 100;
    const thinker: OxModel = {
      respond: async (instructions, _, options) => {
        if (instructions === PLACE_INSTRUCTIONS) asked.push(options?.think);
        return instructions === PLACE_INSTRUCTIONS ? json('unsure', 'low', []) : "I'm OX.";
      },
      proposePurchase: async () => null,
    };
    let n = 0;
    const lastRun = async () => {
      n += 1;
      return { tokens: n % 2 === 0 ? 8192 : 900, ceiling: n % 2 === 0 };
    };
    const { places } = await runModelCheck(thinker, clock(), undefined, 1, { lastRun, memoryMB: () => (mb += 1) });
    expect(places.map((p) => p.think)).toEqual([false, true]);
    expect(asked).toEqual([...EVAL_PLACES.map(() => false), ...EVAL_PLACES.map(() => true)]);
    expect(places[0]!.tokens).toHaveLength(EVAL_PLACES.length);
    expect(places[0]!.ceilings + places[1]!.ceilings).toBe(EVAL_PLACES.length);
    expect(places[1]!.peakMB).toBeGreaterThan(places[0]!.peakMB);
    expect(places[0]!.millis).toHaveLength(EVAL_PLACES.length);
  });

  it('takes the median', () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2);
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
