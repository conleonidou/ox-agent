import { KIND_LABEL, PLACE_KINDS } from './kinds';
import { foldWords, KIND_WORDS, kindAtStart, kindOfWords, readPlaceStatement, type NamedKind, type NamedPlace } from './statement';

const KIDS = 'm-kids';
const CORAL = 'm-coral';
const LAB = 'm-lab';
const ANNEX = 'm-annex';
const places: NamedPlace[] = [
  { merchantId: KIDS, names: ['Private Kindergarten Kids', ''] },
  { merchantId: CORAL, names: ['Coral - Ps54', 'Shell'] },
  { merchantId: LAB, names: ['Coffee Lab'] },
  { merchantId: ANNEX, names: ['Coffee Lab Annex'] },
];
const read = (text: string, context: string | null = null) => readPlaceStatement(text, places, context);

describe('the words for each kind', () => {
  const kinds = Object.keys(KIND_WORDS) as NamedKind[];

  it('cover every kind but "other", each with its own label', () => {
    expect([...kinds].sort()).toEqual(PLACE_KINDS.filter((k) => k !== 'other').sort());
    for (const kind of kinds) {
      expect(kindOfWords(KIND_LABEL[kind])).toBe(kind);
      for (const words of KIND_WORDS[kind]) expect(kindOfWords(words)).toBe(kind);
    }
    expect(kindOfWords(KIND_LABEL.other)).toBeNull();
  });

  it('give each word to one kind only', () => {
    const seen = new Map<string, NamedKind>();
    for (const kind of kinds) {
      for (const words of [KIND_LABEL[kind], ...KIND_WORDS[kind]]) {
        const folded = foldWords(words);
        expect([folded, seen.get(folded) ?? kind]).toEqual([folded, kind]);
        seen.set(folded, kind);
      }
    }
  });

  it('read case, accents, apostrophes and describing words, and nothing beyond the list', () => {
    expect(kindOfWords('Kids School')).toBe('education');
    expect(kindOfWords('private kindergarten')).toBe('education');
    expect(kindOfWords('CAFE')).toBe('cafe');
    expect(kindOfWords('Café')).toBe('cafe');
    expect(kindOfWords("doctor's")).toBe('health');
    expect(kindOfWords('pre-school')).toBe('education');
    expect(kindOfWords('gas station')).toBe('fuel');
    expect(kindOfWords('school run')).toBeNull();
    expect(kindOfWords('trampoline park')).toBeNull();
    expect(kindOfWords('kids')).toBeNull();
  });

  it('find the kind words begin with, the longest name first', () => {
    expect(kindAtStart('kids school that you told me about')).toBe('education');
    expect(kindAtStart('service station on the corner')).toBe('fuel');
    expect(kindAtStart('service')).toBe('services');
    expect(kindAtStart('place you go to')).toBeNull();
    expect(kindAtStart('regular stop')).toBeNull();
  });
});

describe('a typed statement about a place', () => {
  it("reads the owner's sentence as education", () => {
    expect(read('Private Kindergarten Kids is a Kids School')).toEqual({ type: 'kind', merchantId: KIDS, kind: 'education' });
  });

  it('reads the plain forms, by the card name or the name the person gave', () => {
    expect(read('Coral - Ps54 is a petrol station.')).toEqual({ type: 'kind', merchantId: CORAL, kind: 'fuel' });
    expect(read('shell is a gas station')).toEqual({ type: 'kind', merchantId: CORAL, kind: 'fuel' });
    expect(read('No, Coffee Lab is actually a bakery')).toEqual({ type: 'kind', merchantId: LAB, kind: 'bakery' });
    expect(read('Coffee Lab is a bakery, not a café')).toEqual({ type: 'kind', merchantId: LAB, kind: 'bakery' });
    expect(read('I think Coffee Lab Annex is the university')).toEqual({ type: 'kind', merchantId: ANNEX, kind: 'education' });
    expect(read('Coffee Lab was a pub')).toEqual({ type: 'kind', merchantId: LAB, kind: 'bar' });
  });

  it('reads "it\'s a …" only for the place OX last asked about', () => {
    expect(read("it's a kindergarten", KIDS)).toEqual({ type: 'kind', merchantId: KIDS, kind: 'education' });
    expect(read('It’s a nursery.', KIDS)).toEqual({ type: 'kind', merchantId: KIDS, kind: 'education' });
    expect(read('that is a school', KIDS)).toEqual({ type: 'kind', merchantId: KIDS, kind: 'education' });
    expect(read("it's a kindergarten")).toBeNull();
    expect(read("it's a kindergarten", 'gone')).toBeNull();
    // A name wins over the place in context.
    expect(read('Coffee Lab is a bakery', KIDS)).toEqual({ type: 'kind', merchantId: LAB, kind: 'bakery' });
    // Too often about something else to answer with the list.
    expect(read("it's a shame", KIDS)).toBeNull();
    expect(read("it's a trampoline park", KIDS)).toBeNull();
  });

  it('says the kind is not on the list for a short "X is a …" it has no word for', () => {
    expect(read('Coffee Lab is a trampoline park')).toEqual({ type: 'unlisted', merchantId: LAB });
    expect(read('Private Kindergarten Kids is an aquarium')).toEqual({ type: 'unlisted', merchantId: KIDS });
  });

  it('leaves everything else to OX as a question', () => {
    for (const text of [
      'Is Coffee Lab a café?',
      'Coffee Lab is a café?',
      'How am I doing with Coffee Lab?',
      'Coffee Lab is not a café',
      "Coffee Lab isn't a café",
      'Coffee Lab is no longer a bakery',
      'Coffee Lab is closed today',
      'Coffee Lab is a bit expensive',
      'Coffee Lab is a great place',
      'Coffee Lab is a 10 minute walk',
      'Coffee Lab is a place I go to every single week',
      'Coffee Lab is a school and Coral - Ps54 is a bakery',
      'Coffee Lab is a bakery near Coral - Ps54',
      'I went to Coffee Lab and it is a bakery',
      'Zorbas is a bakery',
      'is a bakery',
      '',
    ]) {
      expect([text, read(text, null)]).toEqual([text, null]);
    }
  });

  it('never reads a place name as words, and keeps the most specific name', () => {
    // "Private Kindergarten Kids" holds a kind word; only what follows "is a" counts.
    expect(read('Private Kindergarten Kids is a café')).toEqual({ type: 'kind', merchantId: KIDS, kind: 'cafe' });
    expect(read('Coffee Lab Annex is a bakery')).toEqual({ type: 'kind', merchantId: ANNEX, kind: 'bakery' });
  });
});
