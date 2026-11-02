import type { Clock } from '../core/time';
import { DEFAULT_VISIT_POLICY, validateVisit, visitObservation, type VisitInput, type VisitReason } from '../core/visits';
import { decodeInstant, decodePayload, encodeInstant } from './codec';
import { ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * Stores validated iOS visits as Life Graph observations (docs/visits-design.md, sections 6 and 8).
 * Visits have no derived records yet, so deleting one only tombstones it.
 */

export type VisitOutcome = 'STORED' | 'ALREADY_STORED' | 'DELETED' | VisitReason;

/** A stored visit as the visit sheet lists it. */
export type StoredVisit = Readonly<{ id: string; arrival: number; departure: number; accuracyM: number }>;

const DAY = 86_400_000;

export class VisitStore {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  /** Idempotent: a visit delivered again is kept once, and one the person deleted is never recreated. */
  record(input: VisitInput): VisitOutcome {
    const result = validateVisit(input);
    if (result.kind === 'unresolved') return result.reason;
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
        return { id, arrival: Number(p.arrival), departure: Number(p.departure), accuracyM: Number(p.accuracy_m) };
      });
  }

  /** Deletes one visit; false when it is not a live visit. */
  delete(id: string): boolean {
    return this.deleteWhere('AND id = ?', id) === 1;
  }

  /** The daily retention rule: visits that arrived more than a year ago are deleted. */
  prune(): number {
    const cutoff = encodeInstant(this.clock.now() - DEFAULT_VISIT_POLICY.retentionDays * DAY);
    return this.deleteWhere('AND occurredAt < ?', cutoff);
  }

  /** "Delete all visits". */
  deleteAll(): number {
    return this.deleteWhere('');
  }

  private deleteWhere(condition: string, ...args: string[]): number {
    return this.sql.atomic(() => {
      const ids = this.sql
        .all<{ id: string }>(`SELECT id FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT' ${condition}`, ...args)
        .map((r) => r.id);
      const observations = new ObservationRepository(this.sql, this.clock);
      ids.forEach((id) => observations.delete(id));
      return ids.length;
    });
  }
}
