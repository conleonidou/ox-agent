import { ed25519, ed25519Verify } from '../../../test/node-crypto';
import { utf8 } from '../ids';
import { parseCatalog, verifyCatalog } from './catalog';
import { btoaBytes, canonicalJson } from './payload';

const b64 = (bytes: Uint8Array) => btoaBytes(bytes);
const filled = (length: number, value: number) => b64(new Uint8Array(length).fill(value));

const catalog = {
  schema: 'catalog.v1',
  issuedAt: '2026-11-01T10:00:00Z',
  partners: [
    {
      id: 'coffee-lab-nicosia',
      displayName: 'Coffee Lab',
      merchantAliases: ['COFFEE LAB'],
      purpose: 'Relevant coffee offers',
      leadKey: filled(32, 7),
      campaigns: ['autumn-2026'],
    },
  ],
};
type Key = ReturnType<typeof ed25519>;
const signed = (body: unknown, key: Key) => ({ catalog: body, signature: b64(key.sign(Uint8Array.from(utf8(canonicalJson(body as never))))) });

describe('signed partner catalog', () => {
  const ox = ed25519();
  const pinned = b64(ox.publicKey);

  it('accepts exactly what OX signed', () => {
    expect(verifyCatalog(signed(catalog, ox), pinned, ed25519Verify)).toEqual({ kind: 'verified', catalog });
  });

  it('rejects a catalog changed after signing, signed by another key, or with no key pinned', () => {
    const good = signed(catalog, ox);
    const tampered = { ...good, catalog: { ...catalog, partners: [{ ...catalog.partners[0], leadKey: filled(32, 9) }] } };
    expect(verifyCatalog(tampered, pinned, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'BAD_SIGNATURE' });
    expect(verifyCatalog(signed(catalog, ed25519()), pinned, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'BAD_SIGNATURE' });
    expect(verifyCatalog(good, null, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'NO_PINNED_KEY' });
    expect(verifyCatalog(null, pinned, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'NO_CATALOG' });
    expect(verifyCatalog({ ...good, extra: 1 }, pinned, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'MALFORMED' });
  });

  it('rejects a correctly signed catalog that breaks the format, whole', () => {
    const partner = catalog.partners[0]!;
    for (const bad of [
      { ...catalog, schema: 'catalog.v2' },
      { ...catalog, partners: [{ ...partner, merchantAliases: ['Coffee Lab'] }] },
      { ...catalog, partners: [{ ...partner, leadKey: filled(31, 0) }] },
      { ...catalog, partners: [{ ...partner, script: 'return true' }] },
      { ...catalog, partners: [partner, partner] },
    ]) {
      expect(parseCatalog(bad)).toBeNull();
      expect(verifyCatalog(signed(bad, ox), pinned, ed25519Verify)).toEqual({ kind: 'rejected', reason: 'MALFORMED' });
    }
  });
});
