import { decimalMean } from './decimal';
import { md5, nameUuid, utf8 } from './ids';

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

describe('md5 and name-based UUIDs', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    ['1234567890'.repeat(8), '57edf4a22be3c955ac49da2e2107b67a'],
  ])('RFC 1321 vector %j', (input, digest) => {
    expect(hex(md5(utf8(input)))).toBe(digest);
  });

  it('formats a version 3 UUID', () => {
    expect(nameUuid('merchant-relationship:m')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('encodes non-ASCII text as UTF-8', () => {
    expect(utf8('é€😀')).toEqual([0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
  });
});

describe('decimal mean (BigDecimal semantics)', () => {
  it('keeps eight 0.80 scores exactly at the 0.80 threshold (the PR-009 bug)', () => {
    let naive = 0;
    for (let i = 0; i < 8; i++) naive += 0.8;
    expect(naive / 8).not.toBe(0.8);
    expect(decimalMean(Array(8).fill(0.8))).toBe(0.8);
  });

  it('matches exact decimal arithmetic for mixed scores', () => {
    expect(decimalMean([0.98, 0.9, 0.85])).toBe(0.91);
    expect(decimalMean([0.1, 0.2])).toBe(0.15);
    expect(decimalMean([1, 0])).toBe(0.5);
    expect(decimalMean([0])).toBe(0);
    expect(() => decimalMean([])).toThrow(RangeError);
  });
});
