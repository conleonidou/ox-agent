import type { EvidenceVisit } from '../core/places';
import type { Clock } from '../core/time';
import { PLACE_LOOKUP_POLICY } from '../core/privacy';
import {
  confirmedShop,
  mapGaps,
  matchPurchases,
  rejectedStopObservation,
  REJECTED_STOP_RETENTION_DAYS,
  DEFAULT_VISIT_POLICY,
  parseCandidates,
  pinPickerStart,
  PURCHASE_GRACE_MS,
  placeAnchors,
  placePins,
  placesObservation,
  unmatchedVisits,
  validateVisit,
  visitsByPlace,
  visitObservation,
  type PlaceAnchor,
  type PlaceCandidate,
  type PinPickerStart,
  type PlacedVisit,
  type PlacePin,
  type PlacePurchase,
  type MapGap,
  type PlacesResult,
  type PlaceVisits,
  type RecordingHistory,
  type RejectedReason,
  type RejectedStop,
  type UserPins,
  type VisitInput,
  type VisitReason,
} from '../core/visits';
import { decodeInstant, decodePayload, encodeInstant } from './codec';
import { PlacePinStore } from './place-pins';
import { ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * Stores validated iOS visits as Life Graph observations (docs/visits-design.md, sections 6 and 8),
 * and the shops found near each (docs/place-lookup-design.md, section 4.4) as VISIT_PLACES
 * observations that name their visit. Deleting a visit deletes those with it (guardrail 8).
 * Stops OX rejects as too short or too rough are kept as VISIT_REJECTED observations, times and
 * reason only, for 30 days (docs/welcome-setup-design.md, section 6.1); Delete all visits deletes them.
 *
 * Anchors, pins, visit counts and the map's gap lines all take the pins the person placed
 * (`PlacePinStore`; docs/places-map-design.md, G7): such a pin is the place's anchor.
 */

export type VisitOutcome = 'STORED' | 'ALREADY_STORED' | 'DELETED' | VisitReason;

/**
 * A stored visit as the visit sheet lists it. `places` is null until a lookup found an answer; `shop`
 * is the one candidate an Apple Pay purchase during the visit confirms (docs/place-lookup-design.md, 5).
 */
export type StoredVisit = Readonly<{
  id: string;
  arrival: number;
  departure: number;
  accuracyM: number;
  places: PlaceCandidate[] | null;
  shop: PlaceCandidate | null;
}>;

/** A visit whose nearby shops are still to be looked up. */
export type PendingLookup = Readonly<{ id: string; arrival: number; latE4: number; lonE4: number; lat: number; lon: number; accuracyM: number }>;

const LIVE_PLACES = "deletedAt IS NULL AND sourceType = 'VISIT_PLACES'";
const LIVE_REJECTED = "deletedAt IS NULL AND sourceType = 'VISIT_REJECTED'";

const DAY = 86_400_000;

export class VisitStore {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  /**
   * Idempotent: a visit delivered again is kept once, and one the person deleted is never recreated.
   * A stop rejected as `TOO_SHORT` or `INACCURATE` is kept as its times and reason only, also once.
   */
  record(input: VisitInput): VisitOutcome {
    const result = validateVisit(input);
    if (result.kind === 'unresolved') {
      const rejected = rejectedStopObservation(input, result.reason);
      if (rejected !== null) {
        this.sql.atomic(() => {
          if (this.sql.get('SELECT 1 FROM observations WHERE id = ?', rejected.id) === undefined) {
            new ObservationRepository(this.sql, this.clock).ingest(rejected);
          }
        });
      }
      return result.reason;
    }
    const observation = visitObservation(result.value);
    return this.sql.atomic(() => {
      const old = this.sql.get<{ deletedAt: string | null }>('SELECT deletedAt FROM observations WHERE id = ?', observation.id);
      if (old?.deletedAt != null) return 'DELETED';
      // The ID is the visit's times and position; a re-delivery with another accuracy is the same visit.
      if (old !== undefined) return 'ALREADY_STORED';
      new ObservationRepository(this.sql, this.clock).ingest(observation);
      return 'STORED';
    });
  }

  /** Live rejected stops, oldest first: times and reason only. */
  rejectedStops(): RejectedStop[] {
    return this.sql
      .all<{ id: string; json: string }>(`SELECT id, normalizedPayloadJson AS json FROM observations WHERE ${LIVE_REJECTED} ORDER BY occurredAt, id`)
      .map(({ id, json }) => {
        const p = decodePayload(json);
        return { id, arrival: Number(p.arrival), departure: Number(p.departure), reason: p.reason as RejectedReason };
      });
  }

  /**
   * Why each place with Apple Pay purchases isn't on the map, by merchant ID, as of now; pinned
   * places and places no line fits are absent (docs/welcome-setup-design.md, section 6.1).
   */
  mapGaps(recording: RecordingHistory): ReadonlyMap<string, MapGap> {
    return mapGaps(this.placedVisits(), this.placePurchases(), this.rejectedStops(), recording, DEFAULT_VISIT_POLICY, new Set(this.userPins().keys()));
  }

  /** The daily rule for rejected stops: those that arrived more than 30 days ago are deleted. */
  pruneRejected(): number {
    const cutoff = encodeInstant(this.clock.now() - REJECTED_STOP_RETENTION_DAYS * DAY);
    return this.deleteRejected('AND occurredAt < ?', cutoff);
  }

  private deleteRejected(condition: string, ...args: string[]): number {
    return this.sql.atomic(() => {
      const ids = this.sql.all<{ id: string }>(`SELECT id FROM observations WHERE ${LIVE_REJECTED} ${condition}`, ...args).map((r) => r.id);
      const observations = new ObservationRepository(this.sql, this.clock);
      ids.forEach((id) => observations.delete(id));
      return ids.length;
    });
  }

  /** Live (not deleted) visits. */
  count(): number {
    return this.sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT'")!.n;
  }

  lastVisitMillis(): number | null {
    const row = this.sql.get<{ last: string | null }>(
      "SELECT MAX(occurredAt) AS last FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT'",
    )!;
    return row.last === null ? null : decodeInstant(row.last);
  }

  /** The newest live visits, newest first. */
  recent(limit: number): StoredVisit[] {
    return this.sql
      .all<{ id: string; normalizedPayloadJson: string }>(
        "SELECT id, normalizedPayloadJson FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT' ORDER BY occurredAt DESC, id LIMIT ?",
        limit,
      )
      .map(({ id, normalizedPayloadJson }) => {
        const p = decodePayload(normalizedPayloadJson);
        const arrival = Number(p.arrival);
        const departure = Number(p.departure);
        const places = this.found(id);
        const shop = places === null ? null : confirmedShop({ arrival, departure }, places, this.applePayBetween(arrival, departure));
        return { id, arrival, departure, accuracyM: Number(p.accuracy_m), places, shop };
      });
  }

  /** Live Apple Pay purchases during a visit, with the grace either side. Bank messages don't count (D5). */
  private applePayBetween(arrival: number, departure: number): { descriptor: string; occurredAtMillis: number }[] {
    return this.sql
      .all<{ occurredAt: string; json: string }>(
        "SELECT occurredAt, normalizedPayloadJson AS json FROM observations WHERE deletedAt IS NULL AND sourceType = 'WALLET_SHORTCUT' AND occurredAt >= ? AND occurredAt <= ?",
        encodeInstant(arrival - PURCHASE_GRACE_MS),
        encodeInstant(departure + PURCHASE_GRACE_MS),
      )
      .map((r) => ({ descriptor: decodePayload(r.json).merchant_descriptor ?? '', occurredAtMillis: decodeInstant(r.occurredAt) }));
  }

  /** The candidates found for a visit; null while none were found. */
  private found(visitId: string): PlaceCandidate[] | null {
    const row = this.foundRow(visitId);
    return row === undefined ? null : parseCandidates(decodePayload(row.json).candidates);
  }

  private foundRow(visitId: string): { id: string; json: string } | undefined {
    return this.sql.get<{ id: string; json: string }>(
      `SELECT id, normalizedPayloadJson AS json FROM observations WHERE ${LIVE_PLACES} AND json_extract(normalizedPayloadJson, '$.visit_id') = ? AND json_extract(normalizedPayloadJson, '$.status') = 'FOUND'`,
      visitId,
    );
  }

  /**
   * The newest full-precision visit with no answer yet, fewer than 3 failed attempts and not in
   * `skip`. Visits stored rounded only are never looked up.
   */
  pendingLookup(skip: ReadonlySet<string>): PendingLookup | null {
    const rows = this.sql.all<{ id: string; json: string }>(
      `SELECT v.id, v.normalizedPayloadJson AS json FROM observations v
       WHERE v.deletedAt IS NULL AND v.sourceType = 'VISIT' AND json_extract(v.normalizedPayloadJson, '$.lat') IS NOT NULL
       AND (SELECT COUNT(*) FROM observations p WHERE p.deletedAt IS NULL AND p.sourceType = 'VISIT_PLACES' AND json_extract(p.normalizedPayloadJson, '$.visit_id') = v.id AND json_extract(p.normalizedPayloadJson, '$.status') = 'FOUND') = 0
       AND (SELECT COUNT(*) FROM observations p WHERE p.deletedAt IS NULL AND p.sourceType = 'VISIT_PLACES' AND json_extract(p.normalizedPayloadJson, '$.visit_id') = v.id) < ?
       ORDER BY v.occurredAt DESC, v.id`,
      PLACE_LOOKUP_POLICY.maxAttempts,
    );
    const row = rows.find((r) => !skip.has(r.id));
    if (row === undefined) return null;
    const p = decodePayload(row.json);
    return {
      id: row.id,
      arrival: Number(p.arrival),
      latE4: Number(p.lat_e4),
      lonE4: Number(p.lon_e4),
      lat: Number(p.lat),
      lon: Number(p.lon),
      accuracyM: Number(p.accuracy_m),
    };
  }

  /** Candidates found for the same E4 cell in the last 30 days, so that place is not asked about again. */
  cachedPlaces(latE4: number, lonE4: number): PlaceCandidate[] | null {
    const since = encodeInstant(this.clock.now() - PLACE_LOOKUP_POLICY.cacheDays * DAY);
    const row = this.sql.get<{ json: string }>(
      `SELECT normalizedPayloadJson AS json FROM observations WHERE ${LIVE_PLACES} AND receivedAt >= ?
       AND json_extract(normalizedPayloadJson, '$.status') = 'FOUND' AND json_extract(normalizedPayloadJson, '$.lat_e4') = ? AND json_extract(normalizedPayloadJson, '$.lon_e4') = ?
       ORDER BY receivedAt DESC LIMIT 1`,
      since,
      String(latE4),
      String(lonE4),
    );
    return row === undefined ? null : parseCandidates(decodePayload(row.json).candidates);
  }

  /** Records a lookup's outcome for a live visit; false when the visit is gone or already answered. */
  recordPlaces(visit: PendingLookup, result: PlacesResult): boolean {
    const observation = placesObservation(visit, result);
    return this.sql.atomic(() => {
      const live = this.sql.get("SELECT 1 FROM observations WHERE id = ? AND deletedAt IS NULL AND sourceType = 'VISIT'", visit.id);
      const exists = this.sql.get('SELECT 1 FROM observations WHERE id = ?', observation.id);
      if (live === undefined || exists !== undefined) return false;
      new ObservationRepository(this.sql, this.clock).ingest(observation);
      return true;
    });
  }

  /** Failed lookups recorded for a visit. */
  failedAttempts(visitId: string): number {
    return this.sql.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM observations WHERE ${LIVE_PLACES} AND json_extract(normalizedPayloadJson, '$.visit_id') = ? AND json_extract(normalizedPayloadJson, '$.status') = 'FAILED'`,
      visitId,
    )!.n;
  }

  /** Every live visit's times and E4 position, for the place rules (docs/visits-design.md, section 7). */
  private placedVisits(): PlacedVisit[] {
    return this.sql
      .all<{ id: string; json: string }>("SELECT id, normalizedPayloadJson AS json FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT'")
      .map(({ id, json }) => {
        const p = decodePayload(json);
        return { id, arrival: Number(p.arrival), departure: Number(p.departure), latE4: Number(p.lat_e4), lonE4: Number(p.lon_e4) };
      });
  }

  /** Live Apple Pay purchases and the place each was resolved to. Bank messages don't count (D5). */
  private placePurchases(): PlacePurchase[] {
    return this.sql
      .all<{ id: string; merchantId: string; occurredAt: string }>(
        `SELECT DISTINCT o.id, e.merchantId, o.occurredAt FROM merchant_events e
         JOIN provenance_edges p ON p.derivedId = e.id JOIN observations o ON o.id = p.sourceId
         WHERE o.deletedAt IS NULL AND o.sourceType = 'WALLET_SHORTCUT'`,
      )
      .map((r) => ({ id: r.id, merchantId: r.merchantId, occurredAtMillis: decodeInstant(r.occurredAt) }));
  }

  /** The pins the person placed that are in force, by merchant ID. */
  private userPins(): UserPins {
    return new PlacePinStore(this.sql, this.clock).inForce();
  }

  /** The visits at each place that has an anchor, by merchant ID, as of now. */
  atPlaces(): ReadonlyMap<string, PlaceVisits> {
    return visitsByPlace(this.placedVisits(), this.placePurchases(), this.clock.now(), DEFAULT_VISIT_POLICY, this.userPins());
  }

  /**
   * The visits made during each place's Apple Pay purchases, by merchant ID, with the shops found
   * near each: the stays and nearby shops of a place's evidence pack (docs/place-kinds-design.md, 3.1).
   */
  paidVisits(): ReadonlyMap<string, EvidenceVisit[]> {
    const visits = this.placedVisits();
    const purchases = this.placePurchases();
    const matches = matchPurchases(visits, purchases);
    const out = new Map<string, Map<string, EvidenceVisit>>();
    for (const p of purchases) {
      const v = matches.get(p.id);
      if (v === undefined) continue;
      const own = out.get(p.merchantId) ?? new Map<string, EvidenceVisit>();
      if (!own.has(v.id)) {
        const row = this.foundRow(v.id);
        own.set(v.id, {
          visitId: v.id,
          arrival: v.arrival,
          departure: v.departure,
          nearby: row === undefined ? null : parseCandidates(decodePayload(row.json).candidates),
          nearbyObservationId: row?.id ?? null,
        });
      }
      out.set(p.merchantId, own);
    }
    return new Map([...out].map(([m, own]) => [m, [...own.values()]]));
  }

  /** Every place's anchor or why it has none, as of now (docs/visits-design.md, section 7.3). */
  anchors(): PlaceAnchor[] {
    return placeAnchors(this.placedVisits(), this.placePurchases(), DEFAULT_VISIT_POLICY, this.userPins());
  }

  /** Where the home map pins each place, by merchant ID (docs/places-map-design.md, section 3). */
  pins(): ReadonlyMap<string, PlacePin> {
    return placePins(this.placedVisits(), this.placePurchases(), DEFAULT_VISIT_POLICY, this.userPins());
  }

  /** Where the pin picker opens for a place, or null while no place is pinned (decision G7). */
  pickerStart(merchantId: string): PinPickerStart | null {
    return pinPickerStart(merchantId, this.pins());
  }

  /**
   * The daily 30-day rule: deletes visits near no place and made during no purchase. Any live
   * purchase keeps a visit, resolved or not and bank messages included.
   */
  pruneUnmatched(): number {
    const visits = this.placedVisits();
    const times = this.sql
      .all<{ occurredAt: string }>("SELECT occurredAt FROM observations WHERE deletedAt IS NULL AND sourceType IN ('WALLET_SHORTCUT', 'BANK_MESSAGE')")
      .map((r) => decodeInstant(r.occurredAt));
    const ids = unmatchedVisits(visits, placeAnchors(visits, this.placePurchases(), DEFAULT_VISIT_POLICY, this.userPins()), times, this.clock.now());
    return ids.reduce((n, id) => n + (this.delete(id) ? 1 : 0), 0);
  }

  /** Deletes one visit and what was found near it; false when it is not a live visit. */
  delete(id: string): boolean {
    return this.deleteWhere('AND id = ?', id) === 1;
  }

  /** The daily retention rule: visits that arrived more than a year ago are deleted. */
  prune(): number {
    const cutoff = encodeInstant(this.clock.now() - DEFAULT_VISIT_POLICY.retentionDays * DAY);
    return this.deleteWhere('AND occurredAt < ?', cutoff);
  }

  /** "Delete all visits": every visit, what was found near each, and every rejected stop. Returns the visits deleted. */
  deleteAll(): number {
    return this.sql.atomic(() => {
      this.deleteRejected('');
      return this.deleteWhere('');
    });
  }

  private deleteWhere(condition: string, ...args: string[]): number {
    return this.sql.atomic(() => {
      const ids = this.sql
        .all<{ id: string }>(`SELECT id FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT' ${condition}`, ...args)
        .map((r) => r.id);
      const observations = new ObservationRepository(this.sql, this.clock);
      for (const id of ids) {
        observations.delete(id);
        this.sql
          .all<{ id: string }>(`SELECT id FROM observations WHERE ${LIVE_PLACES} AND json_extract(normalizedPayloadJson, '$.visit_id') = ?`, id)
          .forEach((p) => observations.delete(p.id));
      }
      return ids.length;
    });
  }
}
