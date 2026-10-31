import { requireInstant } from '../core/model';

/**
 * Column encodings shared with the Kotlin reference (core:database StorageConverters): instants are
 * ISO-8601 UTC with exactly nine fractional digits ("2026-10-16T09:00:00.123000000Z"), fixed width
 * for years 0001–9999, so text order is chronological order. The app works in milliseconds; a stored
 * value with sub-millisecond digits cannot be represented and is rejected rather than rounded.
 */
export function encodeInstant(millis: number): string {
  requireInstant(millis);
  const iso = new Date(millis).toISOString(); // YYYY-MM-DDTHH:MM:SS.sssZ
  return `${iso.slice(0, -1)}000000Z`;
}

const INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3})000000Z$/;

export function decodeInstant(value: string): number {
  const match = INSTANT.exec(value);
  if (match === null) throw new RangeError(`Unsupported stored instant ${value}`);
  const millis = Date.parse(`${match[1]}Z`);
  requireInstant(millis);
  return millis;
}

export const encodeOptionalInstant = (millis: number | null): string | null =>
  millis === null ? null : encodeInstant(millis);

export const decodeOptionalInstant = (value: string | null): number | null =>
  value === null ? null : decodeInstant(value);

/** Normalized observation values: a JSON object of strings with keys in sorted (UTF-16) order. */
export function encodePayload(values: Readonly<Record<string, string>>): string {
  const keys = Object.keys(values).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(values[k])}`).join(',')}}`;
}

export function decodePayload(json: string): Record<string, string> {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RangeError('Normalized payload must be an object');
  }
  const entries = Object.entries(parsed);
  if (!entries.every(([, v]) => typeof v === 'string')) throw new RangeError('Normalized values must be strings');
  return Object.fromEntries(entries) as Record<string, string>;
}
