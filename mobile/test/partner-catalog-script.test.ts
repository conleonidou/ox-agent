/** The owner's signing script and the app agree on canonical JSON and Ed25519 (no shared code). */
import { verifyCatalog } from '../src/core/leads/catalog';
import { ed25519Verify } from './node-crypto';

type Exec = (file: string, args: string[], options: { encoding: 'utf8' }) => string;
type Fs = {
  mkdtempSync(prefix: string): string;
  writeFileSync(path: string, data: string): void;
  readFileSync(path: string, encoding: 'utf8'): string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { execFileSync } = require('node:child_process') as { execFileSync: Exec };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('node:fs') as Fs;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const os = require('node:os') as { tmpdir(): string };

/** Jest runs from mobile/. */
const { process } = globalThis as unknown as { process: { cwd(): string } };
const SCRIPT = `${process.cwd()}/../scripts/partner_catalog.mjs`;
const run = (...args: string[]) => execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8' });

it('signs a catalog the app verifies, and keeps the private key out of the repository', () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/ox-catalog-`);
  const key = `${dir}/key.pem`;
  const pinned = /CATALOG_PUBLIC_KEY = '([^']+)'/.exec(run('keygen', key))![1]!;
  const catalog = {
    schema: 'catalog.v1',
    issuedAt: '2026-11-01T10:00:00Z',
    partners: [
      { id: 'coffee-lab-nicosia', displayName: 'Café “Lab”', merchantAliases: ['COFFEE LAB'], purpose: 'Offers', leadKey: btoa('k'.repeat(32)), campaigns: [] },
    ],
  };
  fs.writeFileSync(`${dir}/catalog.json`, JSON.stringify(catalog));
  // A temporary output keeps the bundled catalog untouched.
  const out = `${dir}/signed.json`;
  run('sign', `${dir}/catalog.json`, key, out);
  expect(verifyCatalog(JSON.parse(fs.readFileSync(out, 'utf8')), pinned, ed25519Verify)).toEqual({ kind: 'verified', catalog });
  expect(() => run('keygen', `${process.cwd()}/test/inside.pem`)).toThrow();
});
