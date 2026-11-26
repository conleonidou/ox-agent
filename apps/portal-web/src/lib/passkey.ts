/**
 * Passkey helpers for one-step sign-in and unlock (contract §3). The WebAuthn `prf` extension gives
 * 32 secret bytes per passkey; they unwrap the person's access key in this browser and must never be
 * sent anywhere. These helpers add the extension to options, take the output out of a response
 * (deleting it before the response is posted), and ask the passkey locally for a re-unlock.
 */

/** A passkey's PRF output, kept in memory only until it has been used. */
export type PasskeyPrf = { credentialId: string; prfOutput: Uint8Array };

export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Adds `extensions.prf.eval.first = salt` to WebAuthn options (as bytes, which the library passes through). */
export function withPrf<T extends object>(options: T, prfSalt: string | undefined): T {
  if (!prfSalt) return options;
  const ext = (options as { extensions?: Record<string, unknown> }).extensions ?? {};
  return { ...options, extensions: { ...ext, prf: { eval: { first: b64urlToBytes(prfSalt) } } } } as T;
}

const toBytes = (v: unknown): Uint8Array | null => {
  if (v instanceof ArrayBuffer) return new Uint8Array(v.slice(0));
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  return null;
};

/**
 * Takes the PRF output out of a WebAuthn response JSON and deletes `prf.results`, so the response
 * can be posted (the API refuses it otherwise). Returns null when the passkey has no PRF support.
 */
export function takePrf(response: { id: string; clientExtensionResults?: Record<string, unknown> }): PasskeyPrf | null {
  const ext = response.clientExtensionResults as { prf?: { enabled?: boolean; results?: { first?: unknown } } } | undefined;
  const first = toBytes(ext?.prf?.results?.first);
  if (ext?.prf && 'results' in ext.prf) delete ext.prf.results;
  return first && first.length >= 32 ? { credentialId: response.id, prfOutput: first } : null;
}

export const passkeysAvailable = () => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && !!navigator.credentials;

/**
 * Asks one of the given passkeys for its PRF output, locally: the assertion is never sent to the
 * server (contract §3.3 A.1 and C). Null if cancelled or if the passkey can't do PRF.
 */
export async function prfFromPasskey(credentialIds: readonly string[], prfSalt: string): Promise<PasskeyPrf | null> {
  if (!passkeysAvailable()) return null;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: location.hostname,
      allowCredentials: credentialIds.map((id) => ({ type: 'public-key' as const, id: b64urlToBytes(id) })),
      userVerification: 'required',
      timeout: 120_000,
      extensions: { prf: { eval: { first: b64urlToBytes(prfSalt) } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!credential) return null;
  const results = (credential.getClientExtensionResults() as { prf?: { results?: { first?: unknown } } }).prf?.results;
  const first = toBytes(results?.first);
  return first && first.length >= 32 ? { credentialId: bytesToB64url(credential.rawId), prfOutput: first } : null;
}
