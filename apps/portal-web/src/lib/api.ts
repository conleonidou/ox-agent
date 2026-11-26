/**
 * The only network client in the web app: same-origin calls to the portal API (NFR-6). Session is
 * an HttpOnly cookie; every state-changing call echoes the session's CSRF token.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown>,
  ) {
    super(code);
  }
}

let csrf: string | null = null;
let sessionLost: (() => void) | null = null;

export const setCsrf = (token: string | null) => {
  csrf = token;
};
export const onSessionLost = (fn: (() => void) | null) => {
  sessionLost = fn;
};

/**
 * Field names the API refuses (apps/portal-api/src/guard.ts, contract §0.1); checked here too so a
 * bug can't even try to send them. Keep in step with the API's list.
 */
export const SECRET_FIELDS = new Set([
  'privateKey',
  'secretKey',
  'summary',
  'plaintext',
  'passphrase',
  'leadPrivateKey',
  'receiptPrivateKey',
  'accessPrivateKey',
  'prfOutput',
  'keyring',
]);
export function secretField(value: unknown, depth = 0): string | null {
  if (depth > 8 || typeof value !== 'object' || value === null) return null;
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_FIELDS.has(k)) return k;
    // A passkey's PRF output must never leave the browser (contract §0.1).
    if (k === 'prf' && typeof v === 'object' && v !== null && 'results' in v) return 'prf.results';
    const inner = secretField(v, depth + 1);
    if (inner) return inner;
  }
  return null;
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const field = secretField(body);
  if (field) throw new Error(`Refusing to send a field named ${field} to the server.`);
  const headers: Record<string, string> = { accept: 'application/json' };
  // Fastify rejects an empty JSON body, so the content type is only sent with a body.
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  let response: Response;
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'NETWORK', {});
  }
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!response.ok) {
    const code = typeof json.error === 'string' ? json.error : `HTTP_${response.status}`;
    if (response.status === 401 && code === 'UNAUTHENTICATED' && path !== '/api/me') sessionLost?.();
    throw new ApiError(response.status, code, json);
  }
  return json as T;
}

const MESSAGES: Record<string, string> = {
  NETWORK: 'The portal can’t be reached. Check your internet connection and try again.',
  CSRF: 'Your session needs refreshing. Reload the page and try again.',
  UNAUTHENTICATED: 'Your session ended. Sign in again.',
  FORBIDDEN: 'Your role doesn’t allow this.',
  RELAY_NOT_CONNECTED: 'The portal isn’t connected to OX yet, so new customers can’t reach you. Contact your OX partner contact.',
  RELAY_UNAVAILABLE: 'OX can’t be reached right now. Nothing was lost; the portal keeps trying.',
  RELAY_ACK_FAILED: 'New customers were saved, but OX didn’t confirm it. Some may appear twice; copies are set aside automatically.',
  INVITE_REQUIRED: 'This invitation isn’t valid any more. Ask the Owner for a new one.',
  EMAIL_TAKEN: 'Someone on the team already uses this email.',
  INVALID_DETAILS: 'Check your name and email.',
  CHALLENGE_EXPIRED: 'The passkey request expired. Try again.',
  PASSKEY_NOT_VERIFIED: 'The passkey couldn’t be verified. Try again.',
  UNKNOWN_PASSKEY: 'This passkey isn’t registered with this portal.',
  ALREADY_SET_UP: 'This portal is already set up. Sign in instead.',
  LAST_OWNER: 'The team needs at least one Owner.',
  REAUTHENTICATE: 'For safety, confirm it’s you first.',
  ALREADY_A_MEMBER: 'This person is already on the team.',
  INVALID_EMAIL: 'Enter a valid email address.',
  NOT_A_DRAFT: 'Another campaign already uses this name and is no longer a draft. Choose a different name.',
  ONLY_DRAFTS: 'Only drafts can be deleted.',
  INVALID_TRANSITION: 'This campaign changed meanwhile. Reload to see its current status.',
  TOO_NARROW: 'This rule is too narrow: it could reveal exact facts about a customer. Widen the number ranges.',
  NO_REPLY_KEY: 'You can’t send an offer to this customer: their request came from an older version of the OX app.',
  CONFIRM_COPIES_REMOVED: 'Confirm that copies outside the portal are deleted.',
  NOT_FOUND: 'This item is no longer here.',
  PLAINTEXT_NOT_ACCEPTED: 'For privacy, the portal blocked this request because it contained private content. Nothing was sent.',
  // Usability redesign (contract v2)
  INVALID_CODE: 'The offer code wasn’t valid. Close this and try again.',
  CODE_PLACEHOLDER_MISSING: 'The message must contain the code. Put {code} back where the code should go.',
  CODE_IN_CLEAR: 'The code was found in the saved copy of the offer. Nothing was sent; try again.',
  INVALID_EXPIRY: 'Choose an end date within the next year.',
  UNKNOWN_CAMPAIGN: 'This customer’s campaign isn’t one of yours any more. Nothing was sent.',
  DUPLICATE_CODE: 'That code was already used for another offer. Close this and try again; a new code is made each time.',
  TOO_MANY_ATTEMPTS: 'Too many wrong codes in a short time. Wait a few minutes, then try again.',
  NO_KEYS: 'Your business has no inbox key yet. Finish setting up first.',
  NO_ACCESS_KEY: 'This person hasn’t signed in with a passkey yet, so they can’t be given access.',
  ACCESS_KEY_CHANGED: 'This person signed in on a new device meanwhile. Reload and give access again.',
  STALE_KEYS: 'The inbox key changed meanwhile. Unlock again, then give access.',
  KEYS_DIFFER: 'This backup file is for a different inbox key than the one in use.',
  WRONG_PARTNER: 'This backup file belongs to another business.',
  INVALID_RECOVERY_FILE: 'This isn’t a valid backup file.',
  PROOF_FAILED: 'The backup file couldn’t be confirmed. Check you chose the right file and password.',
  NOT_SET_UP: 'Set up your business first, then restore the backup.',
  UNKNOWN_KEY_VERSION: 'An older key in this backup is no longer in use.',
  AUTOMATIC_OFF: 'Automatic handling is switched off in Settings.',
  INVALID_SETTING: 'That setting couldn’t be saved. Try again.',
  INVALID_PRF_SALT: 'Passkey unlock couldn’t be set up on this device. Use the backup password instead.',
  INVALID_WRAPPED_KEY: 'Passkey unlock couldn’t be set up on this device. Use the backup password instead.',
  INVALID_ACCESS_KEY: 'Passkey unlock couldn’t be set up on this device. Use the backup password instead.',
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) {
      const secs = typeof e.body.retryAfterSeconds === 'number' ? e.body.retryAfterSeconds : null;
      if (e.code === 'TOO_MANY_ATTEMPTS' && secs) {
        const mins = Math.max(1, Math.ceil(secs / 60));
        return `Too many wrong codes. Try again in ${mins} ${mins === 1 ? 'minute' : 'minutes'}.`;
      }
      return 'Too many requests in a short time. Wait a minute and try again.';
    }
    const messages = Array.isArray(e.body.messages) ? (e.body.messages as unknown[]).filter((m): m is string => typeof m === 'string') : [];
    return MESSAGES[e.code] ?? (messages.length ? messages.join(' ') : `Something went wrong. Try again, or contact OX support (reference: ${e.code}).`);
  }
  if (e instanceof Error && e.name === 'NotAllowedError') return 'The passkey request was cancelled or timed out.';
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}
