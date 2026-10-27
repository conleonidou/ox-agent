# Relationship features and habit state (PR-006)

`RelationshipEngine(clock, zone, policy).evaluate(merchantId, events)` is a pure JVM calculation. It returns a RelationshipAnalysis or null when no qualifying evidence remains. It does not read/write storage, schedule workers or create negative-event facts. The shared Room test demonstrates persisting its returned relationship via the existing repository.

Only purchase/visit-and-purchase events at/before the injected clock with confidence >=0.80 qualify by default. Identical event IDs are deduplicated; conflicting IDs and mixed-merchant histories fail. Distinct event IDs represent distinct purchases; upstream event inference must avoid emitting two different events for the same purchase. Interval statistics use distinct timestamps so simultaneous purchases cannot establish a routine. Observation IDs from all qualifying events are retained as provenance.

Features include counts within (now-30/90/365 days, now], first/last seen, fractional elapsed hours, median interval, interval MAD, population variance, dominant weekday in the supplied ZoneId (UTC default; ties unknown), regularity and confidence. A deterministic merchant-derived UUID makes replacement stable. Empty/sparse evidence never produces zero-interval division or fictitious missing purchases.

The RFC does not specify an exact regularity formula. The documented initial formula is:

`regularity = 0.8 * inlierFraction / (1 + MAD / median) + 0.2 * dominantWeekdayFraction`

An inlier interval is within 25% of the median. Confidence is mean qualifying event confidence multiplied by min(1, distinct timestamp count / 4). These are configurable prototype heuristics, not calibrated probabilities. Variance is exposed for inspection but MAD drives the robust calculation. All defaults and thresholds live in HabitPolicy.

To establish regularity requires >=4 distinct timestamps/events, regularity >=0.65 and confidence >=0.80. The latest qualifying historical prefix supplies the learned cadence. This permits retrospective imports to recognize a previously regular routine and permits deletion/recomputation to forget a routine whose supporting evidence is gone. Full-history features and learned cadence are separately exposed; they need not have identical intervals after an unusual gap. Historical REGULAR type remains supported while the qualifying prefix is present. Evaluation uses the supplied full history, not only a rolling 365-day subset; callers must not silently truncate the input.

State rules:

- One eligible event: NEW. Multiple events without a supported regular prefix: OCCASIONAL.
- Established routine within the risk window: REGULAR.
- Gap >= max(48 hours, 1.75 * learned interval): AT_RISK.
- Gap >= max(72 hours, 3 * learned interval): LAPSED.
- Gap strictly greater than the lapse threshold plus 180 days: DORMANT.

Cadences longer than 180 days are not learned as regular; they remain occasional rather than being shortened into false lapse alerts. A new purchase resets recency and returns an established historical routine to REGULAR. Section 45 supersedes the earlier RETURNED example; RETURNED remains readable in the enum for compatibility but is not emitted. No confidence-decay formula is invented; dormancy currently uses elapsed time only.

Twenty-four checked-in timeline fixtures cover weekly/daily/quarterly routines, sparse, irregular, seasonal, outlier, return, lapse and dormancy behavior. Focused tests cover exact thresholds, rolling-window edges, duplicate/conflicting events, confidence filtering, future events, provenance, stable IDs, DST/timezones and deletion of evidence. The original Coffee Lab fixture is evaluated at all thirteen checkpoints without generating negative observations.

```sh
./gradlew :domain:habits:test :data:relationships:testDebugUnitTest
./gradlew :data:relationships:connectedDebugAndroidTest
```

Prefix reconstruction prioritizes deterministic correctness for small pilot histories and currently recomputes prefix statistics. Large-history optimization can preserve these contracts later. PR-007 now adds negative-event orchestration; PR-008 adds presentation. No UI changes are implied by this slice.

## Negative events (PR-007)

NegativeEventEngine consumes RelationshipAnalysis. A fact means an expected purchase has not been observed; it cannot establish that no purchase actually occurred. It never adds observations or merchant events. The due threshold is min(risk threshold, learned cadence + max(24 hours, 25% of cadence)). This tolerance is an explicit prototype assumption filling an RFC gap. expectedAt stores this tolerated due time. LOW applies while REGULAR, MEDIUM at AT_RISK, HIGH at LAPSED or DORMANT. Sparse history and a return purchase produce no active negative fact.

One fact per merchant has a stable identifier, evaluation/expectation timestamps, cadence, elapsed gap, heuristic confidence and full supporting observation IDs. RoomHabitRecomputation reads history and replaces both relationship and negative fact in one database transaction; it clears the durable pending marker only on success. Deletion cascades immediately through provenance. A 24-hour unique WorkManager job requiring battery-not-low evaluates all merchants, including quiet ones. New event commits and deletions schedule immediate unique work; startup drains pending work. Android may defer periodic execution, so 24 hours is an interval rather than an exact alarm. Queued work survives process death; no continuous service is used.

The application uses Configuration.Provider and a custom injected WorkerFactory with the default WorkManager initializer removed, following [Android custom configuration](https://developer.android.com/develop/background-work/background-tasks/persistent/configuration/custom-configuration). Workers retry storage failures and propagate cancellation without logging personal data. Scheduler callbacks occur after the storage commit; a scheduling exception cannot undo that commit, and startup/periodic work recovers its durable marker.
