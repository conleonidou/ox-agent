import { offsetWords, shifted } from './pin-moves';

const start = { latE4: 351_700, lonE4: 333_600 };

describe('shifted', () => {
  it('moves one way only, by about the metres asked', () => {
    expect(shifted(start, 'north', 50)).toEqual({ latE4: 351_704, lonE4: 333_600 });
    expect(shifted(start, 'south', 50)).toEqual({ latE4: 351_696, lonE4: 333_600 });
    // A degree of longitude is shorter at 35° north, so the same metres are more units.
    expect(shifted(start, 'east', 50)).toEqual({ latE4: 351_700, lonE4: 333_605 });
    expect(shifted(start, 'west', 50)).toEqual({ latE4: 351_700, lonE4: 333_595 });
  });

  it('always moves, however small the step', () => {
    expect(shifted(start, 'north', 1)).toEqual({ latE4: 351_701, lonE4: 333_600 });
  });
});

describe('offsetWords', () => {
  it('says the pin is where it started', () => {
    expect(offsetWords(start, start)).toBe('Where it started');
  });

  it('gives each direction to the nearest 10 m', () => {
    expect(offsetWords(start, { latE4: 351_704, lonE4: 333_600 })).toBe('40 m north of where it started');
    expect(offsetWords(start, { latE4: 351_696, lonE4: 333_598 })).toBe('40 m south, 20 m west of where it started');
  });

  it('uses kilometres from 1 km', () => {
    expect(offsetWords(start, { latE4: 351_700, lonE4: 333_732 })).toBe('1.2 km east of where it started');
  });
});
