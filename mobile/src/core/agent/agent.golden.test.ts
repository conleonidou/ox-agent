/** Golden parity with the Kotlin agent composer (mobile/test/golden/agent.json). */
import golden from '../../../test/golden/agent.json';
import type { IntelligenceEntry, NegativeEventSeverity, RelationshipState, SignalSource } from '../model';
import { answer, plan, proactive } from './composer';
import type { AgentMessage, AgentMessageDraft, AgentMessageKind, AgentRole } from './message';

const DAY_MS = 86_400_000;

const entries: IntelligenceEntry[] = golden.entries.map((s) => ({
  merchant: { id: s.id, displayName: s.name, normalizedName: s.name.toUpperCase(), category: null, externalRef: null, resolutionConfidence: 0.9, userConfirmed: false },
  relationship: {
    id: `rel-${s.id}`,
    merchantId: s.id,
    firstSeenAtMillis: s.lastSeenMillis - 60 * DAY_MS,
    lastSeenAtMillis: s.lastSeenMillis,
    relationshipType: 'REGULAR',
    state: s.state as RelationshipState,
    confidence: s.confidence,
    updatedAtMillis: s.updatedAtMillis,
    features: {
      eventCount30d: s.counts[0]!,
      eventCount90d: s.counts[1]!,
      eventCount365d: s.counts[2]!,
      medianIntervalHours: 168,
      intervalMadHours: 6,
      dominantDayOfWeek: 5,
      regularityScore: 0.8,
    },
    observationIds: s.relationshipObservations,
  },
  events: [],
  observations: s.observations.map(([id, source]) => ({
    candidate: {
      id: id!,
      source: source as SignalSource,
      occurredAtMillis: s.lastSeenMillis,
      sourcePackage: null,
      normalized: {},
      confidence: 0.9,
      sensitivity: 'PERSONAL',
    },
    receivedAtMillis: s.lastSeenMillis,
  })),
  negativeEvent:
    s.negative === null
      ? null
      : {
          id: s.negative.id,
          merchantId: s.negative.merchantId,
          expectedAtMillis: s.negative.expectedAtMillis,
          evaluatedAtMillis: s.negative.evaluatedAtMillis,
          expectedIntervalHours: s.negative.expectedIntervalHours,
          gapHours: 1,
          confidence: 0.9,
          severity: s.negative.severity as NegativeEventSeverity,
          observationIds: s.negative.observationIds,
        },
}));

const row = (d: AgentMessageDraft) => [
  d.role,
  d.kind,
  d.text,
  d.merchantId ?? null,
  [...(d.evidence ?? [])].sort(),
  d.topic ?? null,
  d.modelPhrased ?? false,
];

describe('golden parity with the Kotlin agent composer', () => {
  it(`reproduces all ${golden.proactive.length} proactive decisions`, () => {
    const mismatches: string[] = [];
    golden.proactive.forEach((c, i) => {
      const history: AgentMessage[] = (c.history as [string, string, string | null, number][]).map(([role, kind, topic, at]) => ({
        id: 'h',
        role: role as AgentRole,
        kind: kind as AgentMessageKind,
        text: 'text',
        merchantId: null,
        topic,
        modelPhrased: false,
        createdAtMillis: at,
      }));
      const got = proactive(c.entries.map((e) => entries[e]!), history, c.sample, c.nowMillis).map(row);
      if (JSON.stringify(got) !== JSON.stringify(c.drafts)) mismatches.push(`proactive ${i}: ${JSON.stringify(got)}`);
    });
    expect(mismatches).toEqual([]);
  });

  it(`reproduces all ${golden.answers.length} answer plans and answers`, () => {
    const mismatches: string[] = [];
    golden.answers.forEach((c, i) => {
      const p = plan(c.question, c.entries.map((e) => entries[e]!), c.sample);
      const got =
        p.kind === 'reply'
          ? { plan: 'reply', draft: row(p.draft) }
          : { plan: 'about', merchantId: p.entry.merchant.id, draft: row(answer(p.entry, c.nowMillis, c.phrased)) };
      const want = c.plan === 'reply' ? { plan: c.plan, draft: c.draft } : { plan: c.plan, merchantId: c.merchantId, draft: c.draft };
      if (JSON.stringify(got) !== JSON.stringify(want)) mismatches.push(`answer ${i} (${c.question}): ${JSON.stringify(got)}`);
    });
    expect(mismatches).toEqual([]);
  });
});
