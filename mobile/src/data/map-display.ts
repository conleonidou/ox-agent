import { evaluateMapDisplay, MAP_DISPLAY_REQUEST, type MapDisplayContext, type MapDisplayDecision } from '../core/privacy';
import type { Clock } from '../core/time';
import { encodeInstant } from './codec';
import { SqlEgressAuditLog } from './repositories';
import type { Sql } from './sql';

const DAY = 86_400_000;

/**
 * Decides whether the home map may show (docs/places-map-design.md, section 4) and audits the
 * decision in the local egress audit, with the payload-free columns of every other row. The map is
 * drawn on every visit to home, so a decision is written once a day per reason, not per screen.
 * An unauditable decision fails closed.
 */
export class MapDisplayCheck {
  private readonly log: SqlEgressAuditLog;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {
    this.log = new SqlEgressAuditLog(sql, clock, newId);
  }

  decide(context: MapDisplayContext): MapDisplayDecision {
    const decision = evaluateMapDisplay(MAP_DISPLAY_REQUEST, context);
    try {
      const seen = this.sql.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM egress_audit WHERE purpose = 'MAP_DISPLAY' AND decision = ? AND reasonCode = ? AND occurredAt >= ?",
        decision.kind,
        decision.reason,
        encodeInstant(this.clock.now() - DAY),
      )!.n;
      if (seen === 0) {
        this.log.insert({
          id: this.newId(),
          occurredAtMillis: this.clock.now(),
          purpose: 'MAP_DISPLAY',
          destinationClass: 'APPLE_MAPS',
          payloadClass: 'MAP_REGION',
          decision: decision.kind,
          reasonCode: decision.reason,
          campaignId: null,
        });
      }
    } catch {
      return { kind: 'DENY', reason: 'AUDIT_UNAVAILABLE' };
    }
    return decision;
  }
}
