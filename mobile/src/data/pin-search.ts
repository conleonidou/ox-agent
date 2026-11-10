import { evaluatePlaceSearch, placeSearchRequest, type MapArea, type PlaceSearchDecision, type PlaceSearchReason } from '../core/privacy';
import type { Clock } from '../core/time';
import { validatePinSearchResults, type PinSearchResult } from '../core/visits';
import { decodeInstant, encodeInstant } from './codec';
import { SqlEgressAuditLog } from './repositories';
import type { Sql } from './sql';

const DAY = 86_400_000;

/** What one search gave: Apple Maps' answers, the check's reason for refusing, or no answer. */
export type PinSearchOutcome = Readonly<{ results: readonly PinSearchResult[] }> | Readonly<{ denied: PlaceSearchReason }> | Readonly<{ failed: true }>;

/** Asks Apple Maps; implemented by the ox-places module, faked in tests. */
export type SearchPlaces = (decision: PlaceSearchDecision, query: string, latE2: number, lonE2: number, spanM: number) => Promise<unknown>;

/**
 * The person's own search in the Move pin picker (docs/places-map-design.md, decision G8). The
 * check decides, the decision is audited, and only an ALLOW reaches Apple Maps, with the typed
 * words and the coarse area the map shows. The audit row has the payload-free columns of every
 * other row: that a search was decided, when, and how, never the words, the area or an answer.
 * Nothing else is written: the answers are returned to the caller and kept nowhere. The allowed
 * rows are also the rate limit, so it survives restarts.
 */
export class PinSearch {
  private readonly log: SqlEgressAuditLog;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
    /** Read fresh before each search: the memory shown, "Show the map", and the map-display decision. */
    private readonly state: () => { personal: boolean; mapOn: boolean; mapShown: boolean },
    private readonly places: SearchPlaces,
  ) {
    this.log = new SqlEgressAuditLog(sql, clock, newId);
  }

  async search(typed: string, area: MapArea): Promise<PinSearchOutcome> {
    const request = placeSearchRequest(typed, area);
    let decision: PlaceSearchDecision;
    try {
      const row = this.sql.get<{ n: number; last: string | null }>(
        "SELECT COUNT(*) AS n, MAX(occurredAt) AS last FROM egress_audit WHERE purpose = 'PLACE_SEARCH' AND decision = 'ALLOW' AND occurredAt >= ?",
        encodeInstant(this.clock.now() - DAY),
      )!;
      decision = evaluatePlaceSearch(request, {
        ...this.state(),
        requestsToday: row.n,
        lastRequestAt: row.last === null ? null : decodeInstant(row.last),
        now: this.clock.now(),
      });
      this.log.insert({
        id: this.newId(),
        occurredAtMillis: this.clock.now(),
        purpose: 'PLACE_SEARCH',
        destinationClass: 'APPLE_MAPS',
        payloadClass: 'TYPED_QUERY_AND_MAP_REGION',
        decision: decision.kind,
        reasonCode: decision.reason,
        campaignId: null,
      });
    } catch {
      // An unauditable decision fails closed, before any request.
      return { denied: 'AUDIT_UNAVAILABLE' };
    }
    if (decision.kind !== 'ALLOW' || request === null) return { denied: decision.reason };
    try {
      const results = validatePinSearchResults(await this.places(decision, request.query, request.latE2, request.lonE2, request.spanM));
      return results === null ? { failed: true } : { results };
    } catch {
      return { failed: true };
    }
  }
}
