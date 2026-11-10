import { isPlaceName, KIND_LABEL, kindPhrase, PLACE_KINDS, placeName, type PlaceProposal } from './kinds';
import {
  describedObservation,
  dueQuestions,
  hiddenObservation,
  kindChoices,
  moreKindChoices,
  needsProposal,
  NO_RECORDS,
  parseDescription,
  parseHidden,
  parseProposal,
  placeUnderstandings,
  proposalObservation,
  staleRecords,
  type PlaceBasis,
  type PlaceRecords,
} from './understanding';

const basis: PlaceBasis = { merchantId: 'm', cardName: 'Coral - Ps54', purchases: 1, evidence: ['o-1', 'v-1'] };
const fuel: PlaceProposal = { kind: 'fuel', confidence: 'high', because: ['name', 'amounts'], knownAs: 'Shell' };

const stored = (proposal: PlaceProposal = fuel, evidence = basis.evidence) => {
  const o = proposalObservation('m', proposal, evidence, 1_000);
  return parseProposal(o.id, 1_000, o.normalized)!;
};
const kindAnswer = (round: string) => {
  const o = describedObservation('m', { step: 'kind', kind: 'fuel' }, round, 2_000);
  return parseDescription(o.id, 2_000, o.normalized)!;
};

describe('the vocabulary', () => {
  it('has a label for every kind and reads with its article', () => {
    expect(PLACE_KINDS.every((k) => KIND_LABEL[k].length > 0)).toBe(true);
    expect(kindPhrase('fuel')).toBe('a petrol station');
    expect(kindPhrase('electronics')).toBe('an electronics shop');
  });

  it('accepts a name the person gives only within the fixed rule', () => {
    expect(placeName('  Shell   Strovolos ')).toBe('Shell Strovolos');
    expect(placeName('Παπαντωνίου')).toBe('Παπαντωνίου');
    expect(placeName("McDonald's & Co.")).toBe("McDonald's & Co.");
    expect(isPlaceName('')).toBe(false);
    expect(isPlaceName('---')).toBe(false);
    expect(isPlaceName('a'.repeat(41))).toBe(false);
    expect(isPlaceName('Shell <script>')).toBe(false);
  });
});

describe('stored records', () => {
  it('read back what they stored; anything malformed counts as none', () => {
    expect(stored()).toMatchObject({ merchantId: 'm', proposal: fuel, evidence: ['o-1', 'v-1'] });
    const o = proposalObservation('m', fuel, basis.evidence, 1_000);
    expect(o.confidence).toBe(0.5);
    expect(parseProposal('x', 1, { ...o.normalized, kind: 'casino' })).toBeNull();
    expect(parseProposal('x', 1, { ...o.normalized, because: '["vibes"]' })).toBeNull();
    expect(parseProposal('x', 1, { ...o.normalized, evidence: '[]' })).toBeNull();
    // A stored knownAs that breaks the rule is dropped, never shown.
    expect(parseProposal('x', 1, { ...o.normalized, known_as: 'Shell!!' })!.proposal.knownAs).toBe('');
    const h = hiddenObservation('m', 'kind', 'NOT_SURE', ['o-1'], 'r', 3_000);
    expect(parseHidden(h.id, 3_000, h.normalized)).toMatchObject({ step: 'kind', reason: 'NOT_SURE', evidence: ['o-1'], round: 'r' });
    expect(parseHidden('x', 1, { ...h.normalized, reason: 'MAYBE' })).toBeNull();
  });
});

describe('placeUnderstandings', () => {
  it('never shows a proposal unasked while the gate is closed', () => {
    const records: PlaceRecords = { ...NO_RECORDS, proposals: [stored()] };
    expect(placeUnderstandings([basis], records)['m']).toMatchObject({ kind: null, probably: false, knownAs: null, proposal: fuel });
    expect(placeUnderstandings([basis], records, true)['m']).toMatchObject({ kind: 'fuel', probably: true });
    expect(placeUnderstandings([basis], { ...NO_RECORDS, proposals: [stored({ ...fuel, confidence: 'medium' })] }, true)['m']!.kind).toBeNull();
  });

  it('counts a proposal only while its evidence is the place evidence now', () => {
    const records: PlaceRecords = { ...NO_RECORDS, proposals: [stored()] };
    const newer = { ...basis, evidence: [...basis.evidence, 'o-2'] };
    const fewer = { ...basis, evidence: ['o-1'] };
    expect(placeUnderstandings([newer], records)['m']).toBeUndefined();
    expect(placeUnderstandings([fewer], records)['m']).toBeUndefined();
    expect(staleRecords([newer], records)).toEqual([records.proposals[0]!.observationId]);
    expect(needsProposal(newer, records)).toBe(true);
    expect(needsProposal(basis, records)).toBe(false);
  });

  it('shows the person’s answer as a fact, and deletes everything once the place is gone', () => {
    const p = stored();
    const answer = kindAnswer(p.observationId);
    const records: PlaceRecords = { ...NO_RECORDS, proposals: [p], descriptions: [answer] };
    expect(placeUnderstandings([basis], records, true)['m']).toMatchObject({ kind: 'fuel', probably: false });
    expect(needsProposal({ ...basis, evidence: ['o-9'] }, records)).toBe(false);
    expect(staleRecords([], records).sort()).toEqual([p.observationId, answer.observationId].sort());
  });
});

describe('dueQuestions', () => {
  it('asks about a proposal, then the name on the sign once the kind is answered', () => {
    const p = stored();
    const [kind] = dueQuestions([basis], { ...NO_RECORDS, proposals: [p] });
    expect(kind).toEqual({ merchantId: 'm', step: 'kind', round: p.observationId, cardName: 'Coral - Ps54', asked: 'fuel', knownAs: 'Shell', evidence: basis.evidence });
    const answer = kindAnswer(p.observationId);
    const [name] = dueQuestions([basis], { ...NO_RECORDS, proposals: [p], descriptions: [answer] });
    expect(name).toMatchObject({ step: 'name', round: answer.observationId, knownAs: 'Shell', evidence: [answer.observationId] });
  });

  it('asks no name without knownAs, or when it is the card name', () => {
    for (const knownAs of ['', 'coral  - ps54']) {
      const p = stored({ ...fuel, knownAs });
      expect(dueQuestions([basis], { ...NO_RECORDS, proposals: [p], descriptions: [kindAnswer(p.observationId)] })).toEqual([]);
    }
  });

  it('asks about `unsure` only from 2 purchases on, and not after Not sure until newer evidence', () => {
    const unsure = stored({ kind: 'unsure', confidence: 'low', because: [], knownAs: '' });
    expect(dueQuestions([basis], { ...NO_RECORDS, proposals: [unsure] })).toEqual([]);
    expect(dueQuestions([{ ...basis, purchases: 2 }], { ...NO_RECORDS, proposals: [unsure] })[0]!.asked).toBeNull();
    const h = hiddenObservation('m', 'kind', 'NOT_SURE', basis.evidence, 'r', 3_000);
    const records: PlaceRecords = { ...NO_RECORDS, proposals: [stored()], hidden: [parseHidden(h.id, 3_000, h.normalized)!] };
    expect(dueQuestions([basis], records)).toEqual([]);
    expect(needsProposal(basis, records)).toBe(false);
    expect(needsProposal({ ...basis, evidence: [...basis.evidence, 'o-2'] }, records)).toBe(true);
  });
});

describe('moreKindChoices', () => {
  it('opens every kind left after the three offered, so each can be chosen, and never "other" or the asked one', () => {
    const offered = kindChoices('cafe', []);
    const more = moreKindChoices('cafe', offered);
    expect(offered).toEqual(['fuel', 'supermarket', 'pharmacy']);
    expect(more).toEqual(['bakery', 'restaurant', 'bar', 'clothing', 'electronics', 'home', 'health', 'beauty', 'sport', 'transport', 'parking', 'entertainment', 'education', 'services']);
    expect([...offered, ...more, 'cafe', 'other'].sort()).toEqual([...PLACE_KINDS].sort());
    // Without a guess, the asked kind is none: every kind but "other" is on offer.
    expect([...kindChoices(null, []), ...moreKindChoices(null, kindChoices(null, []))]).toEqual(PLACE_KINDS.filter((k) => k !== 'other'));
  });
});

describe('kindChoices', () => {
  it('offers the person’s own kinds first, then the vocabulary, never the asked kind or other', () => {
    expect(kindChoices('fuel', [])).toEqual(['supermarket', 'pharmacy', 'cafe']);
    expect(kindChoices(null, [kindAnswer('r'), { ...kindAnswer('s'), kind: 'bar' }, { ...kindAnswer('t'), kind: 'bar' }])).toEqual(['bar', 'fuel', 'supermarket']);
    expect(kindChoices('fuel', [kindAnswer('r'), { ...kindAnswer('s'), kind: 'other' }])).toEqual(['supermarket', 'pharmacy', 'cafe']);
  });
});
