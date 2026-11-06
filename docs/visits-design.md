# Visits in the Life Graph: design proposal

Status: **Approved by the owner on 2 November 2026** (decisions D1–D8 in section 13, all as recommended). V-1 is implemented (PR #36) and V-2 (PR #45); V-1b and V-3 are not built yet. Decision D3 was later replaced by `docs/place-lookup-design.md` (full precision and shop lookup). This document is the source of truth for implementing visits. A change to any decision marked **Decision** needs a new owner decision recorded here first.


Written against: `main` at `b7f42ea` (after PR #33).

## 1. Summary

OX learns where the person goes, on this iPhone only, and connects those places to the places they already pay at.

- **Capture:** iOS's visit service (Core Location `CLVisit`) reports places where the iPhone stayed for a while, with arrival and departure times. It is low-power, needs no constant GPS, and relaunches the app in the background when a visit is ready.
- **Store:** each completed visit becomes one `VISIT` observation in the existing Life Graph. Coordinates are rounded on the device before they are written anywhere.
- **Learn:** when an Apple Pay purchase at a known place happens during a visit, that visit's coordinates become evidence for where the place is. With two such purchases close together, OX knows the place's location (a **place anchor**).
- **Use:** OX can then say "you were at Coffee Lab 6 times this month, and paid with Apple Pay on 4", and later notice visits without a recorded purchase.

Visits never leave the phone. There are no maps, no place-name lookups and no new network use.

## 2. Goals and non-goals

### Goals

1. **Corroborate purchases.** A purchase made while the person was at the place's location is stronger evidence than a purchase alone.
2. **See visits without purchases.** A routine can continue when the person pays another way (cash, a non-Apple Pay card), so OX should not read a missed purchase as a missed visit.
3. **Keep every visit-derived fact explainable.** Each fact traces back to the visit and purchase observations behind it, and is deleted with them.
4. **Work with no visits at all.** Every existing behaviour stays the same when the person never turns visits on, turns them off, or iOS stops delivering them.

### Non-goals (this proposal)

- No naming of places from coordinates: reverse geocoding and point-of-interest search contact Apple's servers (section 9).
- No maps or map snapshots: map tiles are network requests.
- No continuous location tracking, no location background mode, no geofences.
- No change to how purchases resolve to places, to routine learning, or to missed-purchase detection in phases V-1 and V-2 (section 12 explains why).
- No visits in the fictional example until phase V-3.
- No schema change (section 6.4).

## 3. Guardrails

| Guardrail (`AGENTS.md`) | How this design satisfies it |
| --- | --- |
| 1 Local-first | Visits are captured, stored and processed on the iPhone. There is no server component. |
| 2 Deterministic first | Visit validation, place anchors and visit counts are pure TypeScript in `mobile/src/core/visits`, with fixed thresholds and no model. |
| 3 Model is not the authority | The language model never sees coordinates or visit times. From phase V-3 it may see per-place visit counts, as facts, like purchase counts today. |
| 4 Privacy Gate | Nothing new leaves the device. `RAW_LOCATION_HISTORY` is already in `RESTRICTED_PAYLOADS` (`mobile/src/core/privacy/egress.ts`) and stays there. Lead payloads keep their existing rule: no locations (`docs/lead-delivery-plan.md`). |
| 5 No hidden networking | `CLVisit` delivery is local. Geocoding, MapKit search and maps are forbidden and added to the mobile scan (section 9). |
| 6 Structured memory | Visits are observations. Place anchors and visit counts are computed from live observations every time they are read, so they cannot drift from their evidence. |
| 7 Preserve uncertainty | Inaccurate visits are not used. An anchor needs two matching purchases. Competing locations, or a visit near two places, mean "unknown", never a guess. |
| 8 Deletion propagates | Deleting a visit, a purchase or a place removes everything derived from it (section 8). |
| 12 Optional models | Nothing here depends on the model. |

## 4. What iOS provides

- **API:** `CLLocationManager.startMonitoringVisits()`, delivered to `locationManager(_:didVisit:)`. When the app is not running, iOS relaunches it in the background to deliver the visit. Enabling visits on one location manager enables them for all of the app's managers. ([Apple documentation](https://developer.apple.com/documentation/corelocation/cllocationmanager/startmonitoringvisits()))
- **Authorization:** visits are delivered in the background only with **Always** authorization. iOS asks for When In Use first; the Always upgrade is a second prompt.
- **Accuracy:** with **Precise Location** off, visits arrive at reduced accuracy (`CLVisit.horizontalAccuracy` in the kilometres), which is useless for telling shops apart. OX requires Precise Location (**Decision D2**).
- **Two callbacks per visit:** iOS may report an arrival first, with `departureDate == Date.distantFuture`, and the completed visit later. OX records only completed visits.
- **Background mode:** visits do not need `UIBackgroundModes: location`. Do not add it.
- **Known risk:** developers report that `didVisit` stopped being delivered reliably on some devices after iOS 26, and an Apple engineer called it a likely regression (FB21022960; [forum thread](https://developer.apple.com/forums/thread/807301)). Phase V-1b adds a Shortcuts-based fallback, and the setup screen shows when OX last received a visit, so a silent failure is visible.

## 5. User experience

### 5.1 Turning visits on

1. A new sheet, **Visit recording** (`mobile/src/app/visit-setup.tsx`), presented like `wallet-setup` (`formSheet`).
2. It explains, in this order:
   - what OX does with visits;
   - that they never leave the iPhone;
   - that OX never looks up place names or shows maps, so nothing is sent to Apple;
   - that turning it off can delete them.
3. **Turn on visit recording** requests When In Use. It then requests Always and starts monitoring. *(Since 6 November 2026 this is a **Record visits** switch row; with While Using only, a **Continue** button asks for Always. Owner decision, 6 November 2026 ("use switches, per HIG"): on/off settings are list-row switches, label on the left and switch on the right, with their one line under them (HIG Toggles: "Use the switch style only in a list row, where the row gives context").)*
4. The sheet states the outcome:
   - **On:** "Recording visits", then "Last visit: none yet" (then a date). *(Wording as of 6 November 2026.)*
   - **Needs Always:** a button to open Settings, with the exact steps (Location › Always).
   - **Needs Precise Location:** a button to open Settings (Precise Location on).
   - **Denied or restricted:** a button to open Settings.
5. **Turn off visit recording** (turning the **Record visits** switch off, after a confirmation that recorded visits stay) stops monitoring, then offers **Delete all visits** (confirmation: "N visits will be deleted and recording stops. This can't be undone.").

Entry points: a button in the Privacy Center's new Visits section, and an outline button **Visit recording** in Home's footer, beside **Apple Pay recording**.

### 5.2 Place detail (`mobile/src/app/relationship/[merchantId].tsx`)

When the place has an anchor (section 7.3), a `Card` titled **Visits** shows:

- **Description:**
  - "Seen here 6 times in the last 30 days · paid with Apple Pay on 4" (zero cases worded naturally);
  - otherwise "OX learns where this place is after two Apple Pay purchases made while you were there".
- **Content:** the last 10 visits, newest first, each "2 Nov 2026, 08:05 UTC · 25 min · paid" or "· no purchase recorded". Each row has an outline **Not me** button, which deletes that visit (with confirmation).
- **Footer:** an outline button **Visit recording**.

No coordinates, distances or maps are shown anywhere.

When there is no anchor, or visits are off, the card is not shown, so the screen stays exactly as today.

### 5.3 Privacy Center (`mobile/src/app/privacy.tsx`)

Add a section titled **Visits**. *Superseded wording:* the quote below is the original V-1 text. Since `docs/place-lookup-design.md` (section 7) and `docs/places-map-design.md` (section 5) the card names shops and shows a map, and since 6 November 2026 it reads "On · *N* visits recorded", a **Name nearby shops** switch row and a **Show the map** switch row, each with one line saying what is sent to Apple, and a **What Apple sees, what OX keeps** disclosure with the location permission, the anchor rule and the retention below.

> Visits are recorded only after you turn on Visit recording and give OX Always and Precise location. iOS tells OX when you stayed somewhere and for how long. OX rounds the position to about 10 metres before saving it, keeps it on this iPhone only, and never sends it anywhere. OX never looks up place names or shows maps, because that would contact Apple's servers. A visit counts for a place only after two Apple Pay purchases there were made during a visit. Visits that match no place are deleted after 30 days, and every visit after a year. "Delete all visits" removes them all at once.

### 5.4 Wording rules

- Say "visit" and "seen here", never "tracked".
- Never claim the person did not buy something: say "no purchase recorded".
- Copy follows the existing rules: only "OX", no vendor names, monochrome, buttons look tappable.

## 6. Data model

### 6.1 New signal source

`mobile/src/core/model.ts`: add `'VISIT'` to `SIGNAL_SOURCES`, with a doc comment that it is iOS-only, as `WALLET_SHORTCUT` and `BANK_MESSAGE` are. The stored `sourceType` column is text; no schema change is needed.

### 6.2 Visit observation

One completed visit is one observation:

| Field | Value |
| --- | --- |
| `id` | `nameUuid('visit:' + arrivalMillis + ':' + departureMillis + ':' + latE4 + ':' + lonE4)`, so re-delivery is idempotent |
| `source` | `'VISIT'` |
| `occurredAtMillis` | arrival time |
| `sourcePackage` | `null` |
| `sensitivity` | `'SENSITIVE'` |
| `confidence` | `0.9` (fixed; not read by any engine) |
| `normalized` | the payload below |

```json
{
  "type": "VISIT",
  "arrival": "<epoch millis, integer string>",
  "departure": "<epoch millis, integer string>",
  "lat_e4": "<latitude × 10^4, integer string, e.g. \"351702\">",
  "lon_e4": "<longitude × 10^4, integer string, e.g. \"333581\">",
  "accuracy_m": "<horizontal accuracy in whole metres, integer string>"
}
```

- **Rounding (Decision D3):** coordinates are rounded to 4 decimal places (about 11 m north–south, about 9 m east–west in Cyprus) in Swift, before anything is written to disk. Full-precision coordinates never reach JavaScript or storage.
- **Times:** arrival and departure are kept to the millisecond; durations need them.
- **Raw text:** no raw text is stored (`rawTextCiphertext` stays `NULL`).
- **At rest:** the payload is plaintext inside the Life Graph database, like purchases. The database is excluded from backups and protected with `completeUntilFirstUserAuthentication` (`docs/reports/RN-6-report.md`). Encrypting the payload separately is not proposed: it would protect against nothing the file protection doesn't already cover, while the app is running.

### 6.3 Visit validation (`mobile/src/core/visits/visit.ts`)

`validateVisit(input: VisitInput): VisitResult`, pure and in the style of `validateWalletPurchase`:

```ts
type VisitInput = Readonly<{ arrival: number; departure: number; latE4: number; lonE4: number; accuracyM: number; receivedAt: number }>;
type VisitReason = 'INVALID_TIME' | 'IN_PROGRESS' | 'TOO_SHORT' | 'TOO_LONG' | 'INVALID_POSITION' | 'INACCURATE';
type VisitResult = { kind: 'visit'; value: Visit } | { kind: 'unresolved'; reason: VisitReason };
```

Rules, checked in this order:

| Check | Rule | Reason |
| --- | --- | --- |
| Times | Both are valid instants (`requireInstant`), `arrival < departure`, and `departure <= receivedAt + 5 min` | `INVALID_TIME` |
| Completed | `departure` is not `Date.distantFuture`; native already drops these, and core rejects them again | `IN_PROGRESS` |
| Minimum length | `departure − arrival >= 3 min` (`VISIT_MIN_MINUTES`) | `TOO_SHORT` |
| Maximum length | `departure − arrival <= 16 h` (`VISIT_MAX_HOURS`); longer stays are home or work, not a place visit | `TOO_LONG` |
| Position | Integers, `|latE4| <= 900000`, `|lonE4| <= 1800000`, and not both zero | `INVALID_POSITION` |
| Accuracy | An integer, `0 < accuracyM <= 100` (`VISIT_MAX_ACCURACY_M`) | `INACCURATE` |

An unresolved visit is not stored. Its reason is counted (by reason only) for the setup sheet's diagnostics: "Last visit received", "Visits skipped as too inaccurate: N".

### 6.4 No schema change

The Life Graph schema stays at version 5. `openLifeGraph` rejects any other version, and `storage.golden.test.ts` checks the schema against the frozen Kotlin fixture. Visits need neither:

- Visits are rows in `observations`.
- Place anchors and visit counts are **computed when read** from live observations (section 7), not stored. Deletion therefore applies to them automatically, with no new provenance rows.
- No `merchant_events` rows are written for visits in V-1 and V-2. This keeps every existing consumer that counts `entry.events` as purchases correct: the Briefing totals, `placeLine`, the agent facts, `progress()` and the place detail list.

A stored anchor (for example a user-confirmed location) would need a migration to version 6. That is out of scope; section 12 describes it.

## 7. Deterministic logic (`mobile/src/core/visits/`)

All functions are pure: no I/O, no `Date.now()`, time passed in. Constants live in one exported policy object:

```ts
export const DEFAULT_VISIT_POLICY = {
  minMinutes: 3,
  maxHours: 16,
  maxAccuracyM: 100,
  purchaseBeforeArrivalMs: 2 * 60_000,   // Apple Pay at the door, just before iOS marks arrival
  purchaseAfterDepartureMs: 10 * 60_000, // departure is detected late
  anchorRadiusM: 100,
  anchorMinPurchases: 2,
  anchorDominance: 2,                    // the largest cluster must be at least twice the next
  placeRadiusM: 100,
  unmatchedRetentionDays: 30,
  retentionDays: 365,
} as const;
```

### 7.1 Distance

`distanceM(a, b)` uses the equirectangular approximation on the E4 integers:

```
φ1 = a.latE4 / 1e4 × π/180;  φ2 = b.latE4 / 1e4 × π/180;  Δλ = (b.lonE4 − a.lonE4) / 1e4 × π/180
x = Δλ × cos((φ1 + φ2) / 2);  y = φ2 − φ1;  d = 6_371_000 × √(x² + y²)   (metres)
```

It is exact to well under 1 m at these distances, and deterministic for the same inputs.

### 7.2 Purchase–visit match

A purchase observation `p` (live, source `WALLET_SHORTCUT` or `BANK_MESSAGE`, explained by a merchant event of merchant `M`) **matches** visit `v` when:

`v.arrival − purchaseBeforeArrivalMs <= p.occurredAt <= v.departure + purchaseAfterDepartureMs`.

- If several visits match, take the one with the latest `arrival` that is not after `p.occurredAt`. If none starts before it, take the earliest. Ties go to the lower observation ID.
- `BANK_MESSAGE` purchases count only from phase V-2 onwards (**Decision D5**). Their time is the message's arrival, which may lag the payment.

### 7.3 Place anchor

`placeAnchor(merchantId, matches): Anchor | Unknown`:

1. Collect the positions of the visits matched to `M`'s purchases, **one per visit**. Two purchases in one visit count once.
2. If there are fewer than `anchorMinPurchases` positions, the result is `Unknown('NOT_ENOUGH_PURCHASES')`.
3. **Cluster:** for each position, its neighbours are the positions within `anchorRadiusM`. Take the position with the most neighbours (ties go to the lower observation ID) and form a cluster from it and its neighbours. Remove them and repeat to get the next cluster.
4. If the largest cluster has fewer than `anchorMinPurchases` positions, the result is `Unknown('SCATTERED')`. Chains with several branches under one name end up here.
5. If the second-largest cluster is larger than `largest / anchorDominance`, the result is `Unknown('AMBIGUOUS')`.
6. The anchor is the **component-wise median** of the cluster (`latE4`, `lonE4`, with an even-count median rounded down to an integer). It carries `observationIds`: the cluster's visit and purchase observation IDs.

### 7.4 Visits at a place

`placeVisits(anchor, visits, purchases, now): PlaceVisits` lists the visits within `placeRadiusM` of the anchor.

- **Excluded:** any visit also within `placeRadiusM` of another merchant's anchor. Shopping centres are ambiguous, so the visit counts for neither place.
- **Each visit** is marked `paid` if any purchase of `M` matches it (rule 7.2), otherwise `noPurchaseRecorded`.
- **Output:** the visit list, the count in the last 30 days, the count paid in the last 30 days, the last visit, and the `observationIds` of everything used.

Clarified in V-2:
- **Times** are shown in the iPhone's own time zone, as the visit sheet shows them, not in UTC.
- **No anchor, no card:** the place detail shows the Visits card only when the place has an anchor (section 5.2, last paragraph), so the "OX learns where this place is…" description is never shown. With no visit in the last 30 days, it reads "Not seen here in the last 30 days".
- **The 30-day rule keeps more:** a visit made during any live purchase is kept, whether or not that purchase was resolved to a place, and bank messages included. Only anchors and the paid marks follow D5.
- **Two windows:** the shop naming of `docs/place-lookup-design.md` keeps its 10 minutes either side; anchors and the paid marks use the 2 and 10 minutes of section 7.2.

### 7.5 Where it runs

`mobile/src/data/visits.ts` (new) reads the live `VISIT` observations and purchase observations with their merchant IDs. It calls the core functions and returns `PlaceVisits` per merchant. `IntelligenceRepository.snapshot()` is **not** changed. The place detail screen reads visits through a new `useLifeGraph()` field, `visitsFor(merchantId)`, in the personal memory only, until V-3.

Cost: O(visits × purchases) per read, with at most 365 days of data. That is a few thousand comparisons, well under a millisecond. Memoise per snapshot revision, as `read()` does today.

## 8. Retention and deletion

| Trigger | Effect |
| --- | --- |
| Visit older than `retentionDays` (365) | Deleted by the daily check (`dailyCheck` in `mobile/src/state/memory.ts`) through `ObservationRepository.delete` (tombstone, as purchases are deleted) |
| Visit older than `unmatchedRetentionDays` (30) that is near no anchor and matches no purchase | Deleted by the daily check |
| **Not me** on a visit | `deleteObservation('personal', id)`; anchors and counts change on the next read |
| A purchase is deleted, or a place is dismissed | The anchor and counts recompute on the next read; the visits themselves stay, under the two rules above |
| **Delete all visits** | Stops monitoring, clears the native inbox, and deletes every `VISIT` observation in one transaction |
| Visit recording turned off | Monitoring stops and the native inbox is cleared. Stored visits stay until deleted, or the person chooses **Delete all visits** at that moment |

The deletion path is the existing `GraphTransactions.deleteObservation` (`mobile/src/data/graph.ts`). Visits have no derived records, so it simply tombstones them.

## 9. Native module and configuration

### 9.1 `mobile/modules/ox-location` (new Swift Expo module)

Following `ox-notifications`, with an `ExpoAppDelegateSubscriber` that creates the location manager and delegate in `didFinishLaunchingWithOptions`. This is required because iOS relaunches the app in the background to deliver a visit, before any JavaScript runs.

`expo-module.config.json`: `{"platforms":["apple"],"apple":{"modules":["OxLocationModule"],"appDelegateSubscribers":["OxLocationAppDelegate"]}}`.

**Native behaviour:**
- **Collection:** `didVisit` drops visits whose `departureDate == .distantFuture` or whose `horizontalAccuracy < 0`. It rounds coordinates to E4 integers and appends `{id, arrival, departure, latE4, lonE4, accuracyM, receivedAt}` to `LifeGraph/visit-inbox.json`.
- **Storage:** the inbox uses the same directory, file protection (`completeUntilFirstUserAuthentication`), backup exclusion, lock and 500-entry limit as `WalletInbox` (`mobile/intents/OxIntentsModule.swift`).
- **Notification:** after each append it posts a notification, and the module emits `onVisit` while JavaScript observes.
- **Monitoring state:** it is stored in `UserDefaults` (`ox.visits.enabled`). On launch the delegate restarts monitoring only if that flag is set and authorization is still Always.

**JavaScript API** (`mobile/src/platform/visits.ts`):

```ts
type VisitAuthorization = 'notDetermined' | 'whenInUse' | 'always' | 'denied' | 'restricted';
type OxLocationModule = {
  status(): { authorization: VisitAuthorization; precise: boolean; enabled: boolean; lastVisitAt: number | null };
  requestWhenInUse(): Promise<VisitAuthorization>;
  requestAlways(): Promise<VisitAuthorization>;
  start(): void;                       // sets the flag and calls startMonitoringVisits(); requires always + precise
  stop(): void;                        // stopMonitoringVisits(), clears the flag and the inbox
  pendingVisits(): PendingVisit[];
  removeVisits(ids: string[]): void;
  addListener(event: 'onVisit', listener: () => void): EventSubscription;
};
```

### 9.2 Ingestion (`mobile/src/state/memory.ts`)

Add `ingestVisits()`, called from `dailyCheck()` beside `ingestWallet()` and on `onVisit`:

- Each pending visit goes through `validateVisit`.
- Valid visits are stored with `ObservationRepository.ingest`. Re-ingesting identical content is a no-op.
- Before ingesting, check the ID as `PurchaseRecorder.record` does (`mobile/src/data/purchases.ts`). If it belongs to a tombstone (`deletedAt` is set), the person deleted that visit: drop it and never recreate it. Without this check, `ingest` would throw `ObservationConflictError` against the tombstone.
- Every processed visit, stored or rejected, is removed from the inbox.
- A visit that fails to store stays in the inbox for the next run.
- Visits go to personal memory only.

### 9.3 `app.json`

- `NSLocationWhenInUseUsageDescription`: "OX records the places you stay at so it can tell when your routines happen. It stays on this iPhone."
- `NSLocationAlwaysAndWhenInUseUsageDescription`: "With Always, OX can note a visit even when it isn't open. Visits stay on this iPhone and are never sent anywhere."
- **Do not add** `UIBackgroundModes: location` or `NSLocationTemporaryUsageDescriptionDictionary`.

### 9.4 Scan rules (`scripts/check_mobile.py`)

Add to `FORBIDDEN_CODE`, as network APIs with no reviewed exception: `CLGeocoder`, `MKLocalSearch`, `MKLocalPointsOfInterestRequest`, `MKMapView`, `MKMapSnapshotter`, `MKReverseGeocodingRequest`, and SwiftUI `Map(`. Add `expo-location` and `react-native-maps` to `FORBIDDEN_PACKAGES`: both expose geocoding or map tiles. The CI step `iOS (React Native) › Mobile privacy and supply-chain scan` must keep passing.

## 10. Phases

Each phase is one branch and one PR, following `AGENTS.md`.

### V-1: capture, store, delete

- **Scope:**
  - `ox-location` module and inbox;
  - `app.json` keys;
  - `SIGNAL_SOURCES` gains `'VISIT'`;
  - `core/visits/visit.ts` with tests;
  - `ingestVisits`;
  - retention in `dailyCheck` (only the 365-day rule, since there are no anchors yet);
  - the Visit recording sheet;
  - the Privacy Center section;
  - Delete all visits;
  - the scan rules.
- **Acceptance:**
  - With visits off, the app behaves exactly as before: all 142+ tests pass, and no screen changes except the new Privacy section and setup entry.
  - Turning on walks through When In Use, Always and the Precise Location check, and the sheet shows each outcome state.
  - A visit placed in the simulator's inbox file is stored once, even when delivered twice, and appears in the sheet's "Last visit received".
  - Inaccurate, in-progress, too-short and too-long visits are not stored.
  - Delete all visits leaves no `VISIT` observation that isn't a tombstone, and an empty inbox.
  - `check_mobile.py` rejects a file containing `CLGeocoder`.

### V-1b: Shortcuts fallback (optional; recommended because of the iOS 26 regression)

An App Intent `Record visit` (`mobile/intents/RecordVisitIntent.swift`) with one parameter, **Place name**, for the Shortcuts **Arrive** and **Leave** automations the person creates per place.

- **Arrive:** stores the arrival time and place name in the inbox.
- **Leave:** completes the visit.
- **Stored as:** a `VISIT` observation without coordinates (`place_name` instead of `lat_e4`/`lon_e4`).
- **Linking:** the visit links to a merchant by the existing deterministic resolver on the place name. Only `RESOLVED` counts, so there is no anchor step.
- **Scope:** the core rules for this variant are added to this document before implementation.

### V-2: anchors and visit counts

- **Scope:**
  - `core/visits/anchor.ts` and `core/visits/place.ts` with tests;
  - `data/visits.ts`;
  - `visitsFor` in `useLifeGraph`;
  - the Visits card on the place detail;
  - **Not me**;
  - the 30-day unmatched retention;
  - `BANK_MESSAGE` matching, if D5 is approved.
- **Acceptance:**
  - Two purchases at Coffee Lab during visits 40 m apart produce an anchor at their median.
  - One purchase gives `NOT_ENOUGH_PURCHASES`.
  - Two clusters of equal size give `AMBIGUOUS`.
  - A visit within 100 m of two anchors counts for neither.
  - Deleting one of two matched purchases removes the anchor on the next read.
  - **Not me** removes a visit, and its counts update.
  - The routine engine, missed purchases, the Briefing numbers and lead matching are unchanged: the existing golden tests pass untouched.

### V-3: OX understands visits (needs **Decision D6**)

- **Agent facts:** `factsFor` in `mobile/src/core/agent/ox.ts` gains one optional line per place with an anchor: "Coffee Lab: seen there 6 times in the last 30 days, with a purchase recorded on 4." Counts only: no times, no coordinates.
- **Nudges:** when a routine is `AT_RISK` or `LAPSED` and there were visits without a recorded purchase after the last purchase, the nudge adds a sentence: "You've still been there N times since, so you may have paid another way." The relationship state and the missed-purchase record are not changed.
- **Fictional example:** synthetic visits are added to the fictional example (`mobile/src/data/sample.ts`) so it shows the feature.
- **Parity:** golden fixtures have no visits, so their expected outputs are unchanged. New tests cover the added lines.

## 11. Testing

- **Core:** table tests for every rule in sections 6.3 and 7, including boundaries:
  - exactly 3 min, exactly 100 m;
  - a purchase exactly 2 min before arrival;
  - an even-count median;
  - dominance ties.
- **Data:** with the in-memory SQLite driver used by the existing data tests:
  - idempotent ingest;
  - deletion and retention;
  - the "visits off means no change" snapshot comparison against the current `IntelligenceRepository.snapshot()` output.
- **Golden:** `mobile/test/golden/` is frozen Kotlin behaviour and is not edited. Visits add no files there; their tests live next to the code.
- **Simulator:** write entries to the app container's `Library/Application Support/LifeGraph/visit-inbox.json` and relaunch, as the wallet inbox was tested.
- **Device:** a real day with visits on, then the place detail checked against the person's actual movements. Run `xcrun devicectl device info files` to confirm only the inbox and the database hold visit data.
- **CI:** the iOS workflow already runs typecheck, lint, Jest, the scans and, because `mobile/modules` changes, the simulator build.

## 12. Deferred, each needing its own decision

- **Location in merchant resolution.** The resolver already has a 0.15 location weight (`score()` in `mobile/src/core/merchants/resolver.ts`), currently always zero. Feeding anchors into it would let an unconfirmed alias reach `RESOLVED` at 0.85. It is deferred because:
  - a purchase's merchant event would then depend on a visit, so deleting the visit must re-resolve the purchase, which no code does today;
  - the "new place needs one confirmation" rule would change.
- **Changing missed-purchase or routine logic with visits.** The engines are frozen by golden parity. Any change is an RFC-level decision.
- **A stored, user-confirmed place location.** This needs schema version 6 with a migration path. `openLifeGraph` and the storage golden test would have to accept 5 → 6.
- **Visits in lead or campaign evidence.** These are forbidden by the current gate and lead plan, and stay forbidden.
- **Other sources** (Calendar, Health, Journaling Suggestions). Separate proposals.

## 13. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Ask for **Always** location for visit recording | Yes; visits don't work in the background without it |
| D2 | Require **Precise Location**, with no reduced-accuracy mode | Yes; reduced accuracy can't tell shops apart |
| D3 | Round stored coordinates to 4 decimals (about 10 m) | Yes |
| D4 | Retention: unmatched visits 30 days, all visits 365 days | Yes |
| D5 | Use bank-message purchases for anchors from V-2 | No for now; their timing is too loose |
| D6 | Let OX mention visit counts in answers and nudges (V-3) | Yes, after V-2 has run on the device for a few weeks |
| D7 | Build the Shortcuts fallback (V-1b) | Yes, given the iOS 26 visit-delivery reports |
| D8 | Amend RFC v0.4 scope: visits as a local observation source, with the rules in this document | Yes; record it in `AGENTS.md` beside the other owner decisions |

**Owner decision, 2 November 2026:** D1 to D8 approved as recommended. Recorded in `AGENTS.md` (guardrails 1 and 5).
