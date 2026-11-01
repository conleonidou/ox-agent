#!/usr/bin/env node
/**
 * Owner tool for the signed partner catalog (L-2, lead delivery plan 5.3 and D4). Run on your own
 * machine; it makes no network calls.
 *
 *   node scripts/partner_catalog.mjs keygen <private-key.pem>
 *     Creates OX's Ed25519 catalog-signing key. The private key must be kept outside this
 *     repository (the script refuses a path inside it); paste the printed public key into
 *     CATALOG_PUBLIC_KEY in mobile/src/platform/catalog.ts.
 *
 *   node scripts/partner_catalog.mjs sign <catalog.json> <private-key.pem>
 *     Signs a catalog.v1 file and writes mobile/src/data/partner-catalog.signed.json, which the app
 *     bundles and verifies against the pinned key.
 *
 * Canonical JSON here must match canonicalJson in mobile/src/core/leads/payload.ts; a Jest test
 * (partner-catalog-script.test.ts) signs with this script and verifies with the app's code.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'mobile/src/data/partner-catalog.signed.json');

export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value !== 'object') throw new TypeError('Only strings, booleans, null, arrays and objects are canonical');
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

const inside = (path) => !relative(ROOT, resolve(path)).startsWith('..');

function keygen(path) {
  if (!path) throw new Error('Usage: keygen <private-key.pem>');
  if (inside(path)) throw new Error('Keep the private key outside the repository.');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  console.log(`Private key written to ${path} (keep it safe; never commit it).`);
  console.log(`CATALOG_PUBLIC_KEY = '${raw.toString('base64')}'`);
}

function signCatalog(catalogPath, keyPath, out = OUT) {
  if (!catalogPath || !keyPath) throw new Error('Usage: sign <catalog.json> <private-key.pem>');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const key = createPrivateKey(readFileSync(keyPath));
  const signature = sign(null, Buffer.from(canonicalJson(catalog), 'utf8'), key).toString('base64');
  writeFileSync(out, `${JSON.stringify({ catalog, signature }, null, 2)}\n`);
  const raw = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
  console.log(`Signed ${catalog.partners?.length ?? 0} partner(s) into ${out}; verifies with public key ${raw.toString('base64')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'keygen') keygen(...args);
    else if (command === 'sign') signCatalog(...args);
    else throw new Error('Usage: partner_catalog.mjs keygen <private-key.pem> | sign <catalog.json> <private-key.pem>');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
