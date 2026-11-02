import { evaluatePlaceLookup, lookupRadius, PLACE_LOOKUP_POLICY, type PlaceLookupDecision } from '../core/privacy';
import type { Clock } from '../core/time';
import { validateCandidates, type PlaceCandidate } from '../core/visits';
import { decodeInstant, encodeInstant } from './codec';
import { SqlEgressAuditLog } from './repositories';
import type { Sql } from './sql';
import type { VisitStore } from './visits';

const DAY = 86_400_000;

/**
 * Audits every place-lookup decision in the local egress audit (docs/place-lookup-design.md,
 * section 4.5), with the same payload-free columns as the Privacy Gate's rows: never the position.
 * The allowed rows are also the lookup's rate limit, so the limit survives restarts.
 */
export class PlaceLookupAudit {
  private readonly log: SqlEgressAuditLog;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {
    this.log = new SqlEgressAuditLog(sql, clock, newId);
  }

  record(decision: PlaceLookupDecision): void {
    this.log.insert({
      id: this.newId(),
      occurredAtMillis: this.clock.now(),
      purpose: 'PLACE_LOOKUP',
      destinationClass: 'APPLE_MAPS',
      payloadClass: 'VISIT_POSITION',
      decision: decision.kind,
      reasonCode: decision.reason,
      campaignId: null,
    });
  }

  /** Lookups allowed in the last 24 hours, and when the latest was. */
  allowedToday(): { count: number; last: number | null } {
    const row = this.sql.get<{ n: number; last: string | null }>(
      "SELECT COUNT(*) AS n, MAX(occurredAt) AS last FROM egress_audit WHERE purpose = 'PLACE_LOOKUP' AND decision = 'ALLOW' AND occurredAt >= ?",
      encodeInstant(this.clock.now() - DAY),
    )!;
    return { count: row.n, last: row.last === null ? null : decodeInstant(row.last) };
  }
}

/** Asks Apple Maps; implemented by the ox-places module, faked in tests. */
export type NearbyShops = (decision: PlaceLookupDecision, lat: number, lon: number, radiusM: number) => Promise<unknown>;

/**
 * Names the shops near stored visits, one lookup at a time (docs/place-lookup-design.md, 4.1–4.5).
 * Each visit first reuses an answer for its E4 cell from the last 30 days; otherwise the check
 * decides, the decision is audited, and only an ALLOW reaches Apple Maps. A failed lookup is retried
 * on a later run, at most 3 times in all.
 */
export class PlaceLookupRunner {
  private running = false;

  constructor(
    private readonly visits: VisitStore,
    private readonly audit: PlaceLookupAudit,
    private readonly clock: Clock,
    /** Read fresh before each visit: visit recording and the "Name nearby shops" switch. */
    private readonly switches: () => { recording: boolean; lookupsOn: boolean },
    private readonly shops: NearbyShops,
    private readonly wait: (ms: number) => Promise<void>,
  ) {}

  /** Visits answered in this run. Never runs twice at once; at most `limit` visits per run. */
  async run(limit = 10): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    const tried = new Set<string>();
    let answered = 0;
    try {
      for (let i = 0; i < limit; i++) {
        const { recording, lookupsOn } = this.switches();
        // Nothing is asked while either is off, so no request is attempted.
        if (!recording || !lookupsOn) break;
        const visit = this.visits.pendingLookup(tried);
        if (visit === null) break;
        tried.add(visit.id);
        const radiusM = lookupRadius(visit.accuracyM);
        if (radiusM === null) continue;
        const cached = this.visits.cachedPlaces(visit.latE4, visit.lonE4);
        if (cached !== null) {
          if (this.visits.recordPlaces(visit, { kind: 'found', candidates: cached })) answered++;
          continue;
        }
        const previous = this.audit.allowedToday().last;
        const gap = previous === null ? 0 : previous + PLACE_LOOKUP_POLICY.minSpacingMs - this.clock.now();
        if (gap > 0) await this.wait(gap);
        const today = this.audit.allowedToday();
        const decision = evaluatePlaceLookup(
          { purpose: 'PLACE_LOOKUP', destination: 'APPLE_MAPS', payload: 'VISIT_POSITION', lat: visit.lat, lon: visit.lon, radiusM },
          { personal: true, ...this.switches(), requestsToday: today.count, lastRequestAt: today.last, now: this.clock.now() },
        );
        // An unauditable decision throws here, before any request (fail closed).
        this.audit.record(decision);
        if (decision.kind !== 'ALLOW') break;
        let candidates: PlaceCandidate[] | null;
        try {
          candidates = validateCandidates(await this.shops(decision, visit.lat, visit.lon, radiusM));
        } catch {
          candidates = null;
        }
        if (candidates === null) {
          this.visits.recordPlaces(visit, { kind: 'failed', attempt: this.visits.failedAttempts(visit.id) + 1 });
        } else if (this.visits.recordPlaces(visit, { kind: 'found', candidates })) {
          answered++;
        }
      }
    } finally {
      this.running = false;
    }
    return answered;
  }
}
