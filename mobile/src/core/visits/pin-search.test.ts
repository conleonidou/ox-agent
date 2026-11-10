import { validatePinSearchResults } from './pin-search';

const zorbas = { title: 'Zorbas', subtitle: 'Strovolos Avenue 12, Nicosia', latE4: 351_456, lonE4: 333_789 };

describe('pin search results', () => {
  it('keeps the four fields, trimmed, in the order given', () => {
    const second = { title: ' Zorbas \n Bakery ', subtitle: '', latE4: -10, lonE4: 20, phone: '123', url: 'https://example.com' };
    expect(validatePinSearchResults([zorbas, second])).toEqual([zorbas, { title: 'Zorbas Bakery', subtitle: '', latE4: -10, lonE4: 20 }]);
  });

  it('drops results without a name, off Earth, unrounded or repeated', () => {
    expect(
      validatePinSearchResults([
        { ...zorbas, title: '  ' },
        { ...zorbas, latE4: 900_001 },
        { ...zorbas, lonE4: 33.3789 },
        zorbas,
        { ...zorbas },
      ]),
    ).toEqual([zorbas]);
  });

  it('keeps at most 8 and bounds each line', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...zorbas, title: `Zorbas ${i}` }));
    expect(validatePinSearchResults(many)?.map((r) => r.title)).toEqual(many.slice(0, 8).map((r) => r.title));
    const [long] = validatePinSearchResults([{ ...zorbas, title: 'a'.repeat(500), subtitle: 'b'.repeat(500) }])!;
    expect([long!.title.length, long!.subtitle.length]).toEqual([120, 160]);
  });

  it('gives null for anything that is not a list of results', () => {
    expect(validatePinSearchResults(null)).toBeNull();
    expect(validatePinSearchResults({ results: [] })).toBeNull();
    expect(validatePinSearchResults([zorbas, 'Zorbas'])).toBeNull();
    expect(validatePinSearchResults([{ ...zorbas, subtitle: undefined }])).toBeNull();
    expect(validatePinSearchResults([{ ...zorbas, latE4: '351456' }])).toBeNull();
    expect(validatePinSearchResults([])).toEqual([]);
  });
});
