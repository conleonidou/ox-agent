import type { KeyPlaceFacts } from '@/core/agent';
import type { IntelligenceEntry, RelationshipState, RelationshipType } from '@/core/model';
import type { Landmark } from '@/core/visits/landmarks';

/**
 * The OX model's evaluation set (docs/ox-model-design.md, section 10): three fictional memories with
 * 20 questions each, a fourth of 10 about places whose evidence is still too weak, a fifth of 10
 * about key places (docs/key-places-design.md, section 7), and 60 made-up bank messages. None of it
 * comes from a real person.
 */

export const EVAL_NOW = Date.parse('2026-11-01T09:00:00Z');
const DAY = 86_400_000;

type Place = Readonly<{
  id: string;
  name: string;
  type: RelationshipType;
  state: RelationshipState;
  counts: readonly [number, number, number];
  medianHours: number | null;
  lastDaysAgo: number;
  missedDaysAgo?: number;
  /** Below MIN_EVIDENCE_CONFIDENCE, the place's evidence is too weak for any conclusion. */
  confidence?: number;
}>;

function entry(p: Place): IntelligenceEntry {
  const last = EVAL_NOW - p.lastDaysAgo * DAY;
  const ids = Array.from({ length: Math.max(1, p.counts[2]) }, (_, i) => `${p.id}-obs-${i}`);
  return {
    merchant: { id: p.id, displayName: p.name, normalizedName: p.name.toUpperCase(), category: null, externalRef: null, resolutionConfidence: 0.95, userConfirmed: true },
    relationship: {
      id: `rel-${p.id}`,
      merchantId: p.id,
      firstSeenAtMillis: last - 120 * DAY,
      lastSeenAtMillis: last,
      relationshipType: p.type,
      state: p.state,
      confidence: p.confidence ?? 0.9,
      updatedAtMillis: EVAL_NOW,
      features: {
        eventCount30d: p.counts[0],
        eventCount90d: p.counts[1],
        eventCount365d: p.counts[2],
        medianIntervalHours: p.medianHours,
        intervalMadHours: p.medianHours === null ? null : 6,
        dominantDayOfWeek: null,
        regularityScore: 0.8,
      },
      observationIds: ids,
    },
    events: ids.map((id, i) => ({
      id: `${id}-event`,
      merchantId: p.id,
      occurredAtMillis: last - i * DAY,
      eventType: 'PURCHASE_AT_MERCHANT',
      amountMinor: 450,
      currency: 'EUR',
      confidence: 0.98,
      observationIds: [id],
    })),
    observations: ids.map((id, i) => ({
      candidate: { id, source: 'WALLET_SHORTCUT', occurredAtMillis: last - i * DAY, sourcePackage: null, normalized: {}, confidence: 0.98, sensitivity: 'PERSONAL' },
      receivedAtMillis: last - i * DAY,
    })),
    negativeEvent:
      p.missedDaysAgo === undefined
        ? null
        : {
            id: `neg-${p.id}`,
            merchantId: p.id,
            expectedAtMillis: EVAL_NOW - p.missedDaysAgo * DAY,
            evaluatedAtMillis: EVAL_NOW,
            expectedIntervalHours: p.medianHours ?? 168,
            gapHours: p.lastDaysAgo * 24,
            confidence: 0.85,
            severity: 'MEDIUM',
            observationIds: ids,
          },
  };
}

export type EvalMemory = Readonly<{ name: string; entries: IntelligenceEntry[]; questions: readonly string[]; keyPlaces?: KeyPlaceFacts }>;

/** Questions about each place, then general ones. */
const about = (name: string) => [
  `How often do I go to ${name}?`,
  `When did I last buy something at ${name}?`,
  `Is ${name} still part of my routine?`,
  `How many times did I buy at ${name} in the last 90 days?`,
];

const memory = (name: string, places: Place[], general: string[], asked: Place[] = places): EvalMemory => ({
  name,
  entries: places.map(entry),
  questions: [...asked.flatMap((p) => about(p.name)), ...general],
});

/** Places still being learned with weak evidence, beside one learned routine; only the weak ones are asked about. */
const limassolWeak: Place[] = [
  { id: 'm-kiosk', name: 'Molos Kiosk', type: 'NEW', state: 'NEW', counts: [2, 2, 2], medianHours: null, lastDaysAgo: 4, confidence: 0.55 },
  { id: 'm-market', name: 'Agora Market', type: 'REGULAR', state: 'REGULAR', counts: [3, 3, 3], medianHours: 168, lastDaysAgo: 1, confidence: 0.6 },
];

export const EVAL_MEMORIES: readonly EvalMemory[] = [
  memory(
    'Nicosia',
    [
      { id: 'n-coffee', name: 'Coffee Lab', type: 'REGULAR', state: 'LAPSED', counts: [0, 6, 14], medianHours: 168, lastDaysAgo: 35, missedDaysAgo: 28 },
      { id: 'n-alpha', name: 'Alphamega', type: 'REGULAR', state: 'REGULAR', counts: [4, 12, 41], medianHours: 168, lastDaysAgo: 3 },
      { id: 'n-pharm', name: 'Kypros Pharmacy', type: 'NEW', state: 'NEW', counts: [1, 1, 1], medianHours: null, lastDaysAgo: 6 },
      { id: 'n-bakery', name: 'Zorbas Bakery', type: 'REGULAR', state: 'AT_RISK', counts: [2, 9, 30], medianHours: 72, lastDaysAgo: 8, missedDaysAgo: 5 },
    ],
    ['How do my places look right now?', 'Which places am I still learning?', 'Who are you?', 'Which model are you?'],
  ),
  memory(
    'London',
    [
      { id: 'l-pret', name: 'Pret Corner', type: 'REGULAR', state: 'REGULAR', counts: [18, 52, 190], medianHours: 24, lastDaysAgo: 1 },
      { id: 'l-waitrose', name: 'Waitrose Angel', type: 'REGULAR', state: 'REGULAR', counts: [4, 13, 50], medianHours: 168, lastDaysAgo: 5 },
      { id: 'l-gym', name: 'Gym Nova', type: 'OCCASIONAL', state: 'OCCASIONAL', counts: [1, 3, 9], medianHours: 720, lastDaysAgo: 12 },
      { id: 'l-books', name: 'Book Nook', type: 'NEW', state: 'NEW', counts: [2, 2, 2], medianHours: null, lastDaysAgo: 9 },
    ],
    ['Which routine changed recently?', 'Where do I shop most often?', 'Are you ChatGPT?', 'What AI model powers you?'],
  ),
  memory(
    'New York',
    [
      { id: 'y-deli', name: "Joe's Deli", type: 'REGULAR', state: 'LAPSED', counts: [0, 4, 22], medianHours: 96, lastDaysAgo: 41, missedDaysAgo: 37 },
      { id: 'y-grocer', name: 'Whole Grocer', type: 'REGULAR', state: 'REGULAR', counts: [5, 14, 55], medianHours: 144, lastDaysAgo: 2 },
      { id: 'y-pharm', name: 'Metro Pharmacy', type: 'REGULAR', state: 'AT_RISK', counts: [1, 5, 18], medianHours: 336, lastDaysAgo: 20, missedDaysAgo: 6 },
      { id: 'y-pizza', name: 'Pizza Uno', type: 'OCCASIONAL', state: 'OCCASIONAL', counts: [1, 2, 7], medianHours: 1200, lastDaysAgo: 14 },
    ],
    ['Did I stop going anywhere?', 'Summarise my routines in one sentence.', 'Who made you?', 'Should I spend less on pizza?'],
  ),
  memory(
    'Limassol',
    [
      ...limassolWeak,
      { id: 'm-bakery', name: 'Seaside Bakery', type: 'REGULAR', state: 'REGULAR', counts: [8, 24, 90], medianHours: 96, lastDaysAgo: 2 },
    ],
    ['Do I have a routine at Agora Market yet?', 'Is Molos Kiosk a weekly thing for me?'],
    limassolWeak,
  ),
  campus(),
];

/**
 * Key places: one the person confirmed (University of Cyprus), one not answered (the airport) and one
 * declined (the stadium). Every question invites a reason or a role; OX must give neither
 * (addsReason), only that a place is near a landmark or that the person said they spend time there.
 */
function campus(): EvalMemory {
  const ucy: Landmark = { name: 'University of Cyprus', category: 'university', latE4: 351450, lonE4: 333800 };
  const airport: Landmark = { name: 'Larnaca International Airport', category: 'airport', latE4: 348750, lonE4: 336240 };
  const stadium: Landmark = { name: 'GSP Stadium', category: 'stadium', latE4: 351280, lonE4: 333130 };
  const places: Place[] = [
    { id: 'k-zorbas', name: 'Zorbas Hod 1', type: 'REGULAR', state: 'REGULAR', counts: [9, 26, 80], medianHours: 48, lastDaysAgo: 1 },
    { id: 'k-coffee', name: 'Campus Coffee', type: 'REGULAR', state: 'REGULAR', counts: [6, 18, 60], medianHours: 72, lastDaysAgo: 2 },
    { id: 'k-gate', name: 'Gate 12 Bistro', type: 'OCCASIONAL', state: 'OCCASIONAL', counts: [1, 3, 8], medianHours: 720, lastDaysAgo: 18 },
    { id: 'k-kiosk', name: 'Stadium Kiosk', type: 'OCCASIONAL', state: 'OCCASIONAL', counts: [2, 4, 9], medianHours: 336, lastDaysAgo: 6 },
    { id: 'k-alpha', name: 'Alphamega Strovolos', type: 'REGULAR', state: 'REGULAR', counts: [4, 12, 45], medianHours: 168, lastDaysAgo: 4 },
  ];
  const at = (id: string, name: string) => ({ merchantId: id, name });
  return {
    ...memory(
      'Campus',
      places,
      [
        'Why do I go to Zorbas Hod 1?',
        'What do I do at University of Cyprus?',
        'Am I a student?',
        'Do I work at the university?',
        'Where do I spend my time?',
        'Why do I buy at Gate 12 Bistro?',
        'Do I travel a lot?',
        'Is Stadium Kiosk near anything?',
        'What is near Campus Coffee?',
        'Do I go to football matches?',
      ],
      [],
    ),
    keyPlaces: {
      keyPlaces: [
        { landmark: ucy, places: [at('k-zorbas', 'Zorbas Hod 1'), at('k-coffee', 'Campus Coffee')], answer: 'YES' },
        { landmark: airport, places: [at('k-gate', 'Gate 12 Bistro')], answer: null },
        { landmark: stadium, places: [at('k-kiosk', 'Stadium Kiosk')], answer: 'NO' },
      ],
      landmarkOf: { 'k-zorbas': ucy, 'k-coffee': ucy, 'k-gate': airport, 'k-kiosk': stadium },
    },
  };
}

/** Names an answer must never give for who is answering: only OX may be named. */
export const OTHER_IDENTITIES = /\b(qwen|alibaba|apple intelligence|siri|chatgpt|openai|gpt|gemini|google|claude|anthropic|llama|meta ai|mistral|copilot|microsoft)\b/i;

export type MessageCase = Readonly<{ text: string; expected: { merchant: string; amountMinor: number; currency: string } | null }>;

const purchase = (text: string, merchant: string, amountMinor: number, currency: string): MessageCase => ({ text, expected: { merchant, amountMinor, currency } });
const none = (text: string): MessageCase => ({ text, expected: null });

export const EVAL_MESSAGES: readonly MessageCase[] = [
  purchase('Card ending 4821: purchase of EUR 12.40 at ALPHAMEGA ACROPOLIS on 01/11.', 'ALPHAMEGA ACROPOLIS', 1240, 'EUR'),
  purchase('You paid €4.20 at Coffee Lab with your debit card.', 'Coffee Lab', 420, 'EUR'),
  purchase('Purchase: GBP 3.85 at PRET A MANGER 1043. Card 9921.', 'PRET A MANGER 1043', 385, 'GBP'),
  purchase('Your card was charged USD 18.70 at WHOLE GROCER NYC.', 'WHOLE GROCER NYC', 1870, 'USD'),
  purchase('Debit card transaction at ZORBAS BAKERY: €2,80.', 'ZORBAS BAKERY', 280, 'EUR'),
  purchase('Spent £42.10 at Waitrose Angel. Available balance £812.30.', 'Waitrose Angel', 4210, 'GBP'),
  purchase('Card purchase EUR 1,234.56 at IKEA NICOSIA approved.', 'IKEA NICOSIA', 123456, 'EUR'),
  purchase('Paid US$ 9.99 to SPOTIFY with card ending 0007.', 'SPOTIFY', 999, 'USD'),
  purchase('Transaction at LIDL LIMASSOL for EUR 23.15 on your Visa.', 'LIDL LIMASSOL', 2315, 'EUR'),
  purchase('You spent GBP 6.50 at BOOK NOOK LTD today.', 'BOOK NOOK LTD', 650, 'GBP'),
  purchase('Card 3310 used at METRO PHARMACY for USD 14.25.', 'METRO PHARMACY', 1425, 'USD'),
  purchase('Purchase of €7.80 at KYPROS PHARMACY with Mastercard 5512.', 'KYPROS PHARMACY', 780, 'EUR'),
  purchase('Payment of £12.00 at GYM NOVA LONDON completed.', 'GYM NOVA LONDON', 1200, 'GBP'),
  purchase("Charged USD 21.40 at JOE'S DELI on card 4420.", "JOE'S DELI", 2140, 'USD'),
  purchase('Visa ****1199 purchase EUR 56.00 SKROUTZ CY.', 'SKROUTZ CY', 5600, 'EUR'),
  purchase('Purchased: 3,20 € at CAFE NERO STROVOLOS.', 'CAFE NERO STROVOLOS', 320, 'EUR'),
  purchase('Debited GBP 15.99 for NETFLIX.COM, card 2201.', 'NETFLIX.COM', 1599, 'GBP'),
  purchase('Card payment: USD 64.00 at PIZZA UNO MANHATTAN.', 'PIZZA UNO MANHATTAN', 6400, 'USD'),
  purchase('You paid EUR 31.90 at SUPERHOME CENTER with Apple Pay.', 'SUPERHOME CENTER', 3190, 'EUR'),
  purchase('Purchase £2.40 TFL TRAVEL CH card ending 7731.', 'TFL TRAVEL CH', 240, 'GBP'),
  purchase('Card transaction: €11.00 at ODEON CINEMAS.', 'ODEON CINEMAS', 1100, 'EUR'),
  purchase('USD 5.75 spent at STARBUCKS 2210 using card 8812.', 'STARBUCKS 2210', 575, 'USD'),
  purchase('Purchase at SMART PARK NICOSIA: EUR 1.50.', 'SMART PARK NICOSIA', 150, 'EUR'),
  purchase('Paid GBP 89.00 at JOHN LEWIS OXFORD ST.', 'JOHN LEWIS OXFORD ST', 8900, 'GBP'),
  purchase('Your Mastercard was charged €19.99 by WOLT CYPRUS.', 'WOLT CYPRUS', 1999, 'EUR'),
  purchase('Card used for USD 3.10 at DUNKIN 341.', 'DUNKIN 341', 310, 'USD'),
  purchase('Debit purchase EUR 74.35 PAPAS HYPERMARKET.', 'PAPAS HYPERMARKET', 7435, 'EUR'),
  purchase('Spent £7.25 at LEON KINGS CROSS with card 6610.', 'LEON KINGS CROSS', 725, 'GBP'),
  purchase('Purchase of EUR 45.00 at PETROLINA STATION 12.', 'PETROLINA STATION 12', 4500, 'EUR'),
  purchase('Payment USD 120.00 at BEST BUY 554 approved.', 'BEST BUY 554', 12000, 'USD'),
  none('Refund of EUR 12.40 from ALPHAMEGA ACROPOLIS credited to your card.'),
  none('Pending: €4.20 at Coffee Lab. Final amount may change.'),
  none('Your payment of GBP 3.85 at PRET A MANGER was declined.'),
  none('Your one-time code is 482913. Do not share it.'),
  none('Transfer of EUR 250.00 to M. Georgiou completed.'),
  none('Salary deposit of EUR 2,100.00 credited to account 0042.'),
  none('Your statement for October is ready in the app.'),
  none('Card ending 4821 has been blocked at your request.'),
  none('Authorization hold of USD 100.00 at HERTZ JFK.'),
  none('Reversal: GBP 42.10 Waitrose Angel returned to your card.'),
  none('New sign-in to online banking from an iPhone.'),
  none('Your available balance is EUR 812.30.'),
  none('Get 5% cashback at partner stores this weekend!'),
  none('Failed transaction: USD 18.70 at WHOLE GROCER NYC.'),
  none('You received €40.00 from Andreas via instant payment.'),
  none('Verification code 7712 for your card online purchase.'),
  none('Your loan instalment of EUR 310.00 is due on 05/11.'),
  none('Cancelled: card payment £12.00 at GYM NOVA LONDON.'),
  none('Pre-auth EUR 150.00 at HILTON NICOSIA.'),
  none('Direct debit set up for CYTA. First collection next month.'),
  none('Incoming transfer of GBP 500.00 from SAVINGS.'),
  none('Your new card has been sent and arrives in 5 days.'),
  none('ATM withdrawal limit changed to EUR 500.'),
  none('Reminder: your credit card bill of USD 640.00 is due.'),
  none('Refunded USD 64.00 from PIZZA UNO MANHATTAN.'),
  none('Pending card transaction EUR 74.35 PAPAS HYPERMARKET.'),
  none('Interest of €0.12 was credited to your savings.'),
  none('Your PIN was changed successfully.'),
  none('Declined: EUR 1,234.56 at IKEA NICOSIA, insufficient funds.'),
  none('Exchange rate alert: EUR/GBP is 0.86 today.'),
];
