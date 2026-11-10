import { nameUuid } from '../ids';
import type { ObservationCandidate } from '../model';
import type { Position } from './anchor';

/**
 * A pin the person placed themselves (docs/places-map-design.md, decision G7). It is the place's
 * anchor: it replaces OX's own anchor and its approximate pin until the person clears it. Only the
 * position rounded to 4 decimals (about 10 m, as visits are stored) and when it was set are kept, as
 * one `PLACE_PIN` observation per place, on this iPhone. Routines, missed purchases and merchant
 * resolution never read it.
 */

/** A stored pin: its observation, the place, the E4 position and when the person set it. */
export type UserPin = Readonly<{ observationId: string; merchantId: string; latE4: number; lonE4: number; setAtMillis: number }>;

/**
 * The position to store for a chosen point, in degrees × 10⁴, or null when it is not a point on
 * Earth. Rounded here, so nothing finer than 4 decimals is ever written, whatever the caller sent.
 * (0, 0) is refused as visits refuse it: it is what a missing position looks like.
 */
export function pinPosition(chosen: Readonly<{ latE4: number; lonE4: number }>): Position | null {
  if (typeof chosen.latE4 !== 'number' || typeof chosen.lonE4 !== 'number') return null;
  if (!Number.isFinite(chosen.latE4) || !Number.isFinite(chosen.lonE4)) return null;
  // `+ 0` turns a rounded -0 into 0, so the stored text is never "-0".
  const latE4 = Math.round(chosen.latE4) + 0;
  const lonE4 = Math.round(chosen.lonE4) + 0;
  if (Math.abs(latE4) > 900_000 || Math.abs(lonE4) > 1_800_000 || (latE4 === 0 && lonE4 === 0)) return null;
  return { latE4, lonE4 };
}

/** The observation for a pin the person set at `setAt`. A deleted pin keeps its ID, so `sequence` makes a new one. */
export function userPinObservation(merchantId: string, position: Position, setAt: number, sequence = 0): ObservationCandidate {
  return {
    id: nameUuid(`place-pin:${merchantId}:${setAt}:${sequence}`),
    source: 'PLACE_PIN',
    occurredAtMillis: setAt,
    sourcePackage: null,
    normalized: { type: 'PLACE_PIN', merchant_id: merchantId, lat_e4: String(position.latE4), lon_e4: String(position.lonE4) },
    confidence: 1,
    sensitivity: 'SENSITIVE',
  };
}

const WHOLE = /^-?\d+$/;

/** A stored pin read back, or null when the record is not one. */
export function parseUserPin(observationId: string, setAtMillis: number, payload: Readonly<Record<string, string | undefined>>): UserPin | null {
  const merchantId = payload.merchant_id ?? '';
  // The payload holds whole numbers as text; anything else is not a pin OX wrote.
  if (payload.type !== 'PLACE_PIN' || merchantId.length === 0 || !WHOLE.test(payload.lat_e4 ?? '') || !WHOLE.test(payload.lon_e4 ?? '')) return null;
  const position = pinPosition({ latE4: Number(payload.lat_e4), lonE4: Number(payload.lon_e4) });
  return position === null ? null : { observationId, merchantId, ...position, setAtMillis };
}

const newestFirst = (a: UserPin, b: UserPin) => b.setAtMillis - a.setAtMillis || (a.observationId < b.observationId ? -1 : a.observationId > b.observationId ? 1 : 0);

/**
 * The pin in force for each place: its newest (ties go to the lower observation ID), and only for
 * places in `live`, the places that still have a purchase. A place whose purchases are all gone has
 * no pin, whatever is still stored (guardrail 8).
 */
export function userPinsInForce(stored: readonly UserPin[], live: ReadonlySet<string>): ReadonlyMap<string, UserPin> {
  const out = new Map<string, UserPin>();
  for (const pin of [...stored].sort(newestFirst)) {
    if (live.has(pin.merchantId) && !out.has(pin.merchantId)) out.set(pin.merchantId, pin);
  }
  return out;
}

/** The stored pins in force for no place: superseded ones, and those of places without purchases. */
export function stalePins(stored: readonly UserPin[], live: ReadonlySet<string>): string[] {
  const kept = new Set([...userPinsInForce(stored, live).values()].map((p) => p.observationId));
  return stored
    .filter((p) => !kept.has(p.observationId))
    .map((p) => p.observationId)
    .sort();
}

/**
 * "Same place as…": what happens to the pins when `fromId` is folded into `intoId`. The target's own
 * pin wins; without one, the source's pin moves over, keeping when it was set. `move` is the pin to
 * store again under `intoId`, `remove` the observations to delete.
 */
export function mergedPins(stored: readonly UserPin[], fromId: string, intoId: string): { move: UserPin | null; remove: string[] } {
  const newest = (merchantId: string) => userPinsInForce(stored, new Set([merchantId])).get(merchantId) ?? null;
  return {
    move: newest(intoId) === null ? newest(fromId) : null,
    remove: stored
      .filter((p) => p.merchantId === fromId)
      .map((p) => p.observationId)
      .sort(),
  };
}
