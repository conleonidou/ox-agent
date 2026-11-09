import type { TimeZone } from '../time';
import { UTC } from '../time';
import type { PlaceCandidate } from '../visits/places';
import { EVIDENCE_KEYS, KIND_LABEL, type EvidenceKey, type PlaceEvidence, type PlaceKind } from './kinds';

/**
 * The evidence pack for one place (docs/place-kinds-design.md, section 3.1): what OX already holds
 * on the iPhone, as short lines under fixed keys, for the model to reason over. Pure and
 * deterministic. It holds no coordinates and no dates beyond weekday and hour, and names from a
 * card, a bank message or Apple Maps are cleaned to one short line each, so no text can add a key.
 */

/** A live purchase at the place. */
export type EvidencePurchase = Readonly<{ observationId: string; occurredAtMillis: number; amountMinor: number | null; currency: string | null }>;

/** A visit during an Apple Pay purchase at the place, and the shops Apple Maps found near it. */
export type EvidenceVisit = Readonly<{
  visitId: string;
  arrival: number;
  departure: number;
  /** null until a lookup found an answer. */
  nearby: readonly PlaceCandidate[] | null;
  /** The VISIT_PLACES observation that holds `nearby`, if any. */
  nearbyObservationId: string | null;
}>;

/** One of the person's other places, as they described it. */
export type DescribedPlace = Readonly<{ merchantId: string; name: string; kind: PlaceKind | null; knownAs: string | null; answeredAtMillis: number }>;

export type PlaceEvidenceInput = Readonly<{
  merchantId: string;
  /** The name on the card or bank message. */
  name: string;
  purchases: readonly EvidencePurchase[];
  paidVisits: readonly EvidenceVisit[];
  /** The linked key place's landmark, if any, and the observations behind the link. */
  landmark: Readonly<{ name: string; observationIds: readonly string[] }> | null;
  /** The person's described places; this place itself is left out. */
  described: readonly DescribedPlace[];
}>;

export const EVIDENCE_LIMITS = { purchases: 10, stays: 10, nearby: 5, similar: 5, text: 60 } as const;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One short line of untrusted text: no control characters, no line breaks, bounded. */
export function cleanLine(text: string, max: number = EVIDENCE_LIMITS.text): string {
  return text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/[;]/g, ',')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** "Sat 13:05", in the person's zone. */
export function weekdayHour(millis: number, zone: TimeZone = UTC): string {
  const local = new Date(millis + zone(millis) * 60_000);
  return `${WEEKDAYS[local.getUTCDay()]} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/** "20.00 EUR"; integer arithmetic, like formatAmount. */
function amount(p: EvidencePurchase): string | null {
  if (p.amountMinor === null || p.currency === null || p.currency.length === 0) return null;
  const minor = Math.abs(p.amountMinor);
  return `${p.amountMinor < 0 ? '-' : ''}${Math.trunc(minor / 100)}.${pad(minor % 100)} ${cleanLine(p.currency, 3)}`;
}

/** "47 min", or "2 h 5 min". */
function stay(v: EvidenceVisit): string {
  const minutes = Math.max(0, Math.round((v.departure - v.arrival) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.trunc(minutes / 60)} h${minutes % 60 === 0 ? '' : ` ${minutes % 60} min`}`;
}

/** The shops near the paid visits, each once at its nearest, nearest first. */
function nearby(visits: readonly EvidenceVisit[]): string[] {
  const best = new Map<string, PlaceCandidate>();
  for (const c of visits.flatMap((v) => v.nearby ?? [])) {
    const key = `${cleanLine(c.name)}|${cleanLine(c.category, 32)}`;
    const seen = best.get(key);
    if (seen === undefined || c.distanceM < seen.distanceM) best.set(key, c);
  }
  return [...best.values()]
    .sort((a, b) => a.distanceM - b.distanceM || compare(a.name, b.name))
    .slice(0, EVIDENCE_LIMITS.nearby)
    .map((c) => `${cleanLine(c.name)}, ${cleanLine(c.category, 32) || 'place'}, ${c.distanceM} m`);
}

/** "Kypros Savvides Pharmacy: pharmacy, you said" (", known as …" when they named it). */
function similar(described: readonly DescribedPlace[], merchantId: string): string[] {
  return described
    .filter((d) => d.merchantId !== merchantId && (d.kind !== null || d.knownAs !== null))
    .sort((a, b) => b.answeredAtMillis - a.answeredAtMillis || compare(a.merchantId, b.merchantId))
    .slice(0, EVIDENCE_LIMITS.similar)
    .map((d) => {
      const kind = d.kind === null ? 'kind not given' : KIND_LABEL[d.kind];
      return `${cleanLine(d.name)}: ${kind}, you said${d.knownAs === null ? '' : `, known as ${cleanLine(d.knownAs, 40)}`}`;
    });
}

/** Newest first, then by ID, so the same evidence always reads the same. */
const newestPurchases = (purchases: readonly EvidencePurchase[]) =>
  [...purchases].sort((a, b) => b.occurredAtMillis - a.occurredAtMillis || compare(a.observationId, b.observationId)).slice(0, EVIDENCE_LIMITS.purchases);

/** The pack the model reads for one place; `text` is one line per key, "key: item; item". */
export function placeEvidence(input: PlaceEvidenceInput, zone: TimeZone = UTC): PlaceEvidence {
  const purchases = newestPurchases(input.purchases);
  const visits = [...input.paidVisits].sort((a, b) => b.arrival - a.arrival || compare(a.visitId, b.visitId)).slice(0, EVIDENCE_LIMITS.stays);
  const name = cleanLine(input.name);
  const landmark = input.landmark === null ? '' : cleanLine(input.landmark.name);
  const lines: Record<EvidenceKey, string[]> = {
    name: name.length === 0 ? [] : [name],
    amounts: purchases.flatMap((p) => amount(p) ?? []),
    times: purchases.map((p) => weekdayHour(p.occurredAtMillis, zone)),
    stays: visits.map(stay),
    nearby: nearby(visits),
    landmark: landmark.length === 0 ? [] : [`near ${landmark}`],
    similar: similar(input.described, input.merchantId),
  };
  const keys = EVIDENCE_KEYS.filter((k) => lines[k].length > 0);
  const items: Partial<Record<EvidenceKey, readonly string[]>> = Object.fromEntries(keys.map((k) => [k, lines[k]]));
  return { merchantId: input.merchantId, keys, items, text: keys.map((k) => `${k}: ${lines[k].join('; ')}`).join('\n') };
}

/**
 * The observations a proposal rests on (its provenance): the purchases, the paid visits and their
 * lookups, and the landmark link. The person's answers about other places are not among them: a
 * new answer elsewhere teaches later proposals without discarding this one.
 */
export function evidenceIds(input: PlaceEvidenceInput): string[] {
  return [
    ...new Set([
      ...input.purchases.map((p) => p.observationId),
      ...input.paidVisits.flatMap((v) => [v.visitId, ...(v.nearbyObservationId === null ? [] : [v.nearbyObservationId])]),
      ...(input.landmark?.observationIds ?? []),
    ]),
  ].sort();
}
