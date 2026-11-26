// Copied from ox-agent mobile/src/core/campaigns/decoder.ts at 4a63ea9; only the import path changed.
import { NEGATIVE_EVENT_SEVERITIES, RELATIONSHIP_STATES, type RelationshipState } from './model';
import { campaign, CAMPAIGN_LIMITS, condition, ConstraintError, EVENT_WINDOWS, type Campaign, type CampaignCondition } from './campaign';

/**
 * Strict decoder for untrusted campaign definitions (version 1), ported from the Kotlin reference
 * (domain:offers CampaignRuleDecoder) with golden parity. Rules are data, never code: only the
 * operators in CampaignCondition exist, every field is typed, and anything unknown is rejected.
 * Size, nesting and duplicate keys are checked before parsing. Decoding never throws.
 *
 * It parses JSON itself instead of using JSON.parse so it accepts and rejects exactly what the Kotlin
 * reference (kotlinx.serialization) does, and so numbers keep their original text: "1.0" and "1e0"
 * are not the integer 1 there.
 */

export const CAMPAIGN_REJECTIONS = [
  'TOO_LARGE',
  'TOO_DEEP',
  'DUPLICATE_FIELD',
  'MALFORMED_JSON',
  'UNSUPPORTED_VERSION',
  'UNKNOWN_FIELD',
  'MISSING_FIELD',
  'UNKNOWN_OPERATOR',
  'INVALID_VALUE',
  'CONSTRAINT_VIOLATION',
] as const;
export type CampaignRejection = (typeof CAMPAIGN_REJECTIONS)[number];

export type CampaignDecodeResult = Readonly<{ kind: 'accepted'; campaign: Campaign } | { kind: 'rejected'; reason: CampaignRejection }>;

export const MAX_CAMPAIGN_INPUT_CHARS = 8192;
export const MAX_JSON_NESTING = 16;

const ROOT_FIELDS = ['version', 'id', 'merchantId', 'synthetic', 'validFrom', 'validUntil', 'rule'] as const;
const INTEGER = /^-?[0-9]{1,9}$/;

class Reject extends Error {
  constructor(readonly reason: CampaignRejection) {
    super(reason);
  }
}
const reject = (reason: CampaignRejection): never => {
  throw new Reject(reason);
};

export function decodeCampaign(json: string): CampaignDecodeResult {
  try {
    if (json.length > MAX_CAMPAIGN_INPUT_CHARS) reject('TOO_LARGE');
    prescan(json);
    return { kind: 'accepted', campaign: decodeRoot(parse(json)) };
  } catch (e) {
    if (e instanceof Reject) return { kind: 'rejected', reason: e.reason };
    throw e;
  }
}

// ---- JSON elements, as kotlinx.serialization's tree models them -----------------------------------

type Json =
  | { type: 'object'; entries: Map<string, Json> }
  | { type: 'array'; items: Json[] }
  | { type: 'string'; content: string }
  /** An unquoted literal (number, true, false or anything else), kept as written. */
  | { type: 'literal'; content: string }
  | { type: 'null' };

const WHITESPACE = new Set([' ', '\n', '\r', '\t']);
const TOKEN_END = new Set([' ', '\n', '\r', '\t', ',', ':', '{', '}', '[', ']', '"']);
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** Recursion is safe: prescan has already bounded nesting to MAX_JSON_NESTING. */
function parse(text: string): Json {
  let i = 0;
  const malformed = (): never => reject('MALFORMED_JSON');
  const skip = () => {
    while (i < text.length && WHITESPACE.has(text[i]!)) i++;
  };
  const string = (): string => {
    i++; // opening quote
    let out = '';
    for (;;) {
      if (i >= text.length) malformed();
      const c = text[i]!;
      if (c === '"') {
        i++;
        return out;
      }
      if (c === '\\') {
        const e = text[i + 1];
        if (e === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9A-Fa-f]{4}$/.test(hex)) malformed();
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else if (e !== undefined && ESCAPES[e] !== undefined) {
          out += ESCAPES[e];
          i += 2;
        } else {
          malformed();
        }
      } else {
        out += c;
        i++;
      }
    }
  };
  const value = (): Json => {
    skip();
    const c = text[i];
    if (c === undefined) return malformed();
    if (c === '{') {
      i++;
      const entries = new Map<string, Json>();
      skip();
      if (text[i] === '}') {
        i++;
        return { type: 'object', entries };
      }
      for (;;) {
        skip();
        if (text[i] !== '"') malformed();
        const key = string();
        skip();
        if (text[i] !== ':') malformed();
        i++;
        entries.set(key, value());
        skip();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { type: 'object', entries };
        }
        malformed();
      }
    }
    if (c === '[') {
      i++;
      const items: Json[] = [];
      skip();
      if (text[i] === ']') {
        i++;
        return { type: 'array', items };
      }
      for (;;) {
        items.push(value());
        skip();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { type: 'array', items };
        }
        malformed();
      }
    }
    if (c === '"') return { type: 'string', content: string() };
    const start = i;
    while (i < text.length && !TOKEN_END.has(text[i]!)) i++;
    if (i === start) return malformed();
    const literal = text.slice(start, i);
    return literal === 'null' ? { type: 'null' } : { type: 'literal', content: literal };
  };
  const root = value();
  skip();
  if (i !== text.length) malformed();
  return root;
}

/**
 * Bounds nesting and rejects duplicate object keys (compared after unescaping) without recursion.
 * Syntax errors are left to the parser. A line-by-line port of the Kotlin prescan.
 */
function prescan(json: string): void {
  type Frame = { obj: boolean; keys: Set<string>; expectKey: boolean };
  const stack: Frame[] = [];
  let i = 0;
  while (i < json.length) {
    const c = json[i]!;
    if (c === '{' || c === '[') {
      stack.push({ obj: c === '{', keys: new Set(), expectKey: c === '{' });
      if (stack.length > MAX_JSON_NESTING) reject('TOO_DEEP');
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === ',') {
      const top = stack[stack.length - 1];
      if (top?.obj) top.expectKey = true;
    } else if (c === '"') {
      let key = '';
      i++;
      while (i < json.length && json[i] !== '"') {
        if (json[i] === '\\' && i + 1 < json.length) {
          i++;
          const e = json[i]!;
          if (e === 'u') {
            const hex = json.slice(i + 1, Math.min(i + 5, json.length));
            // Kotlin String.toIntOrNull(16): an optional sign, then hex digits.
            key += /^[+-]?[0-9A-Fa-f]+$/.test(hex) ? String.fromCharCode(parseInt(hex, 16) & 0xffff) : '?';
            i += 4;
          } else {
            key += { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[e] ?? e;
          }
        } else {
          key += json[i];
        }
        i++;
      }
      const frame = stack[stack.length - 1];
      if (frame !== undefined && frame.expectKey) {
        if (frame.keys.has(key)) reject('DUPLICATE_FIELD');
        frame.keys.add(key);
        frame.expectKey = false;
      }
    }
    i++;
  }
}

// ---- Typed decoding, in the Kotlin decoder's order -------------------------------------------------

function fields(element: Json, allowed: readonly string[], required: readonly string[]): Map<string, Json> {
  if (element.type !== 'object') return reject('INVALID_VALUE');
  if ([...element.entries.keys()].some((k) => !allowed.includes(k))) reject('UNKNOWN_FIELD');
  if (required.some((k) => !element.entries.has(k))) reject('MISSING_FIELD');
  return element.entries;
}

function array(element: Json, max: number): Json[] {
  if (element.type !== 'array') return reject('INVALID_VALUE');
  if (element.items.length > max) reject('CONSTRAINT_VIOLATION');
  return element.items;
}

function string(element: Json): string {
  return element.type === 'string' ? element.content : reject('INVALID_VALUE');
}

function literal(element: Json): string {
  return element.type === 'literal' ? element.content : reject('INVALID_VALUE');
}

function int(element: Json): number {
  const text = literal(element);
  if (!INTEGER.test(text)) reject('INVALID_VALUE');
  return Number(text) + 0; // "-0" is 0, as Kotlin toInt gives
}

function boolean(element: Json): boolean {
  const text = literal(element);
  return text === 'true' ? true : text === 'false' ? false : reject('INVALID_VALUE');
}

function enumValue<T extends string>(values: readonly T[], name: string): T {
  return values.find((v) => v === name) ?? reject('INVALID_VALUE');
}

/** Construction errors become CONSTRAINT_VIOLATION; a Reject thrown inside passes through unchanged. */
function constrained<T>(block: () => T): T {
  try {
    return block();
  } catch (e) {
    if (e instanceof ConstraintError) return reject('CONSTRAINT_VIOLATION');
    throw e;
  }
}

/** Java Instant.parse (ISO_INSTANT): seconds required, up to nine fraction digits, Z or an offset. */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2}(?::\d{2})?)$/;

function instant(element: Json): number {
  const m = INSTANT.exec(string(element));
  if (m === null) return reject('INVALID_VALUE');
  const [, y, mo, d, h, mi, s, fraction, zone] = m;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number) as [number, number, number, number, number, number];
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(utc);
  // Strict calendar: 30 February and hour 24 are invalid.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) {
    reject('INVALID_VALUE');
  }
  let offset = 0;
  if (zone !== 'Z') {
    const [oh, om, os = '0'] = zone!.slice(1).split(':');
    if (Number(oh) > 18 || Number(om) > 59 || Number(os) > 59) reject('INVALID_VALUE');
    offset = (zone![0] === '-' ? -1 : 1) * (Number(oh) * 3600 + Number(om) * 60 + Number(os)) * 1000;
  }
  // Instant.toEpochMilli truncates nanoseconds.
  const millis = fraction === undefined ? 0 : Number(fraction.padEnd(3, '0').slice(0, 3));
  return utc - offset + millis;
}

function decodeRoot(element: Json): Campaign {
  const root = fields(element, ROOT_FIELDS, ROOT_FIELDS);
  if (int(root.get('version')!) !== 1) reject('UNSUPPORTED_VERSION');
  const rule = decodeCondition(root.get('rule')!);
  return constrained(() =>
    campaign({
      id: string(root.get('id')!),
      merchantId: string(root.get('merchantId')!),
      rule,
      validFromMillis: instant(root.get('validFrom')!),
      validUntilMillis: instant(root.get('validUntil')!),
      synthetic: boolean(root.get('synthetic')!),
    }),
  );
}

function decodeCondition(element: Json): CampaignCondition {
  if (element.type !== 'object' || element.entries.size !== 1) return reject('INVALID_VALUE');
  const [[operator, value]] = [...element.entries] as [[string, Json]];
  const children = () => array(value, CAMPAIGN_LIMITS.maxChildren).map(decodeCondition);
  switch (operator) {
    case 'all':
      return constrained(() => condition.all(children()));
    case 'anyOf':
      return constrained(() => condition.anyOf(children()));
    case 'stateIn': {
      const names = array(value, CAMPAIGN_LIMITS.maxChildren).map(string);
      if (new Set(names).size !== names.length) reject('INVALID_VALUE');
      return constrained(() => condition.stateIn(new Set<RelationshipState>(names.map((n) => enumValue(RELATIONSHIP_STATES, n)))));
    }
    case 'eventCount': {
      const f = fields(value, ['window', 'min', 'max'], ['window']);
      const window = enumValue(EVENT_WINDOWS, string(f.get('window')!));
      return constrained(() => condition.eventCount(window, optionalInt(f.get('min')), optionalInt(f.get('max'))));
    }
    case 'daysSinceLastPurchase': {
      const f = fields(value, ['min', 'max'], []);
      return constrained(() => condition.daysSinceLastPurchase(optionalInt(f.get('min')), optionalInt(f.get('max'))));
    }
    case 'negativeEventAtLeast':
      return condition.negativeEventAtLeast(enumValue(NEGATIVE_EVENT_SEVERITIES, string(value)));
    default:
      return reject('UNKNOWN_OPERATOR');
  }
}

/** An absent field is null; a present one must be an integer (JSON null is an invalid value). */
const optionalInt = (element: Json | undefined): number | null => (element === undefined ? null : int(element));
