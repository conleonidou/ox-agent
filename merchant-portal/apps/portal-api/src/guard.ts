/**
 * Defence in depth (NFR-1): the API refuses any request body that carries something only a
 * browser may hold: a private key, a passphrase, a passkey PRF output, a decrypted lead, or a key
 * bundle in clear. Matching is by field name at any depth (up to 8 levels).
 */
export const FORBIDDEN_FIELDS = new Set([
  'privateKey',
  'secretKey',
  'summary',
  'plaintext',
  'passphrase',
  // Usability redesign (B10): per-person passkey unlock.
  'leadPrivateKey',
  'receiptPrivateKey',
  'accessPrivateKey',
  'prfOutput',
  'keyring',
]);

/**
 * The name of the first forbidden field, or null. Also refuses WebAuthn PRF results
 * (`clientExtensionResults.prf.results`): the browser must strip them before sending a passkey
 * response, because the PRF output is the secret that unwraps the person's access key.
 */
export function forbiddenField(value: unknown, depth = 0): string | null {
  if (depth > 8 || typeof value !== 'object' || value === null) return null;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_FIELDS.has(k)) return k;
    if (k === 'prf' && typeof v === 'object' && v !== null && 'results' in v) return 'prf.results';
    const inner = forbiddenField(v, depth + 1);
    if (inner) return inner;
  }
  return null;
}
