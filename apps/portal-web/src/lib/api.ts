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

/** Field names the API refuses (routes.ts); checked here too so a bug can't even try to send them. */
const SECRET_FIELDS = new Set(['privateKey', 'secretKey', 'summary', 'plaintext', 'passphrase', 'leadPrivateKey', 'receiptPrivateKey']);
function secretField(value: unknown, depth = 0): string | null {
  if (depth > 8 || typeof value !== 'object' || value === null) return null;
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_FIELDS.has(k)) return k;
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
  NETWORK: 'The portal server can’t be reached. Check your connection and try again.',
  CSRF: 'Your session needs refreshing. Reload the page and try again.',
  UNAUTHENTICATED: 'Your session ended. Sign in again.',
  FORBIDDEN: 'Your role doesn’t allow this.',
  RELAY_NOT_CONNECTED: 'The portal isn’t connected to OX yet, so it can’t receive leads. Contact your OX partner contact.',
  RELAY_UNAVAILABLE: 'OX can’t be reached right now. Nothing was lost; try again in a few minutes.',
  RELAY_ACK_FAILED: 'Your new leads were saved, but OX didn’t confirm it. Some may appear again; copies are set aside automatically.',
  INVITE_REQUIRED: 'This invitation isn’t valid any more. Ask the Owner for a new one.',
  EMAIL_TAKEN: 'Someone on the team already uses this email.',
  INVALID_DETAILS: 'Check your name and email.',
  CHALLENGE_EXPIRED: 'The passkey request expired. Try again.',
  PASSKEY_NOT_VERIFIED: 'The passkey couldn’t be verified. Try again.',
  UNKNOWN_PASSKEY: 'This passkey isn’t registered with this portal.',
  ALREADY_SET_UP: 'This portal is already set up. Sign in instead.',
  LAST_OWNER: 'The team needs at least one Owner.',
  REAUTHENTICATE: 'Confirm it’s you before making someone an Owner.',
  ALREADY_A_MEMBER: 'This person is already on the team.',
  INVALID_EMAIL: 'Enter a valid email address.',
  NOT_A_DRAFT: 'Another campaign already uses this name and is no longer a draft. Choose a different name.',
  ONLY_DRAFTS: 'Only drafts can be deleted.',
  INVALID_TRANSITION: 'This campaign changed meanwhile. Reload to see its current status.',
  TOO_NARROW: 'This rule is too narrow: it could reveal exact facts about a customer. Widen the number ranges.',
  NO_REPLY_KEY: 'You can’t reply to this lead: it came from an older version of the OX app.',
  CONFIRM_COPIES_REMOVED: 'Confirm that copies outside the portal are deleted.',
  NOT_FOUND: 'This item is no longer here.',
  PLAINTEXT_NOT_ACCEPTED: 'For privacy, the portal blocked this request because it contained private content. Nothing was sent.',
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return 'Too many requests in a short time. Wait a minute and try again.';
    const messages = Array.isArray(e.body.messages) ? (e.body.messages as unknown[]).filter((m): m is string => typeof m === 'string') : [];
    return MESSAGES[e.code] ?? (messages.length ? messages.join(' ') : `Something went wrong. Try again, or contact OX support (reference: ${e.code}).`);
  }
  if (e instanceof Error && e.name === 'NotAllowedError') return 'The passkey request was cancelled or timed out.';
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}
