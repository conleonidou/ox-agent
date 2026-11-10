import type { Clock } from '../core/time';
import { mergedPins, parseUserPin, pinPosition, stalePins, userPinObservation, userPinsInForce, type Position, type UserPin } from '../core/visits';
import { decodeInstant, decodePayload } from './codec';
import { ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * The pins the person placed themselves (docs/places-map-design.md, decision G7): one `PLACE_PIN`
 * observation per place, holding the position rounded to 4 decimals and when it was set. Nothing
 * else is stored and nothing here reaches the network. A pin is in force only while its place has a
 * live purchase, so deleting the purchases removes it at once, and `prune` then deletes the record
 * (guardrail 8).
 */

export type SetPinOutcome = 'SET' | 'INVALID_POSITION' | 'UNKNOWN_PLACE';

const LIVE_PINS = "deletedAt IS NULL AND sourceType = 'PLACE_PIN'";

export class PlacePinStore {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  /** Every live pin record, oldest first. */
  private stored(): UserPin[] {
    return this.sql
      .all<{ id: string; occurredAt: string; json: string }>(`SELECT id, occurredAt, normalizedPayloadJson AS json FROM observations WHERE ${LIVE_PINS} ORDER BY occurredAt, id`)
      .flatMap((r) => parseUserPin(r.id, decodeInstant(r.occurredAt), decodePayload(r.json)) ?? []);
  }

  /** The places with a live purchase. A purchase's event goes when its observation is deleted. */
  private livePlaces(): Set<string> {
    return new Set(this.sql.all<{ merchantId: string }>('SELECT DISTINCT merchantId FROM merchant_events').map((r) => r.merchantId));
  }

  /** The pin in force for each place that still has purchases, by merchant ID. */
  inForce(): ReadonlyMap<string, UserPin> {
    return userPinsInForce(this.stored(), this.livePlaces());
  }

  /**
   * The person put this place's pin at `chosen` (degrees × 10⁴): replaces their earlier pin for it.
   * Rounded before it is stored; refused for a point that is not on Earth, and for a place without
   * purchases.
   */
  set(merchantId: string, chosen: Position): SetPinOutcome {
    const position = pinPosition(chosen);
    if (position === null) return 'INVALID_POSITION';
    return this.sql.atomic(() => {
      if (!this.livePlaces().has(merchantId)) return 'UNKNOWN_PLACE';
      this.deleteOf(merchantId);
      this.ingest(merchantId, position, this.clock.now());
      return 'SET';
    });
  }

  /** "Use OX's pin": deletes the person's pin for the place; false when there was none. */
  clear(merchantId: string): boolean {
    return this.sql.atomic(() => this.deleteOf(merchantId) > 0);
  }

  /**
   * "Same place as…": the target's own pin wins; otherwise the source's pin moves to it, keeping
   * when it was set. Nothing stays under the source.
   */
  merge(fromId: string, intoId: string): void {
    this.sql.atomic(() => {
      const { move, remove } = mergedPins(this.stored(), fromId, intoId);
      if (move !== null) this.ingest(intoId, move, move.setAtMillis);
      remove.forEach((id) => this.delete(id));
    });
  }

  /** Deletes the pins of places whose purchases are all gone, and any superseded record. */
  prune(): number {
    return this.sql.atomic(() => {
      const ids = stalePins(this.stored(), this.livePlaces());
      ids.forEach((id) => this.delete(id));
      return ids.length;
    });
  }

  private deleteOf(merchantId: string): number {
    const own = this.stored().filter((p) => p.merchantId === merchantId);
    own.forEach((p) => this.delete(p.observationId));
    return own.length;
  }

  private delete(id: string): void {
    new ObservationRepository(this.sql, this.clock).delete(id);
  }

  /** A deleted pin keeps its ID, so the next free sequence number makes this one new. */
  private ingest(merchantId: string, position: Position, setAt: number): void {
    let sequence = 0;
    while (this.sql.get('SELECT 1 FROM observations WHERE id = ?', userPinObservation(merchantId, position, setAt, sequence).id) !== undefined) sequence++;
    new ObservationRepository(this.sql, this.clock).ingest(userPinObservation(merchantId, position, setAt, sequence));
  }
}
