# Exact visits and shop lookup: design amendment

Status: **Approved by the owner on 2 November 2026** (P1–P6, all as recommended) **and implemented:** L-1 in PR #40, L-2 in PR #41, L-3 in PR #42. This amends `docs/visits-design.md` (decision D3 and its "no reverse geocoding or maps" rule) and AGENTS.md guardrails 1 and 5. This document is the source of truth for implementing them, as `docs/visits-design.md` is for the rest of visits.

Written against: `main` at `68bdb67` (after PR #38).

## 1. What the owner asked for

> I want full precision and to know which shop is at the exact location, this could be an exception to the privacy rules only for the location.

Two changes follow:

1. **Full precision.** Store each visit's position exactly as iOS reports it, instead of rounded to 4 decimals (about 10 m).
2. **Shop lookup.** Ask Apple Maps which shops are near a visit's position and show their names.

The second is the first time OX sends anything about the person off the iPhone automatically. It is a privacy exception limited to one purpose (naming the shops near a visit), one recipient (Apple Maps through iOS's MapKit) and one payload (one position, nothing else).

## 2. What these changes can and cannot do

- **Full precision doesn't make iOS's estimate better.** A `CLVisit` comes with `horizontalAccuracy`, usually 20 to 100 m and more indoors. The stored digits become exact; the person's real position is still only known within that radius. OX keeps showing and using the accuracy.
- **A lookup returns candidates, not an answer.** In a mall or on a high street, ten shops can lie within the accuracy radius. Apple Maps tells OX which shops are near, and how far each is from the reported position. It cannot say which one the person was in.
- **The Apple Pay purchase settles it.** A purchase made during the visit names the shop. When the purchase's place name matches one of the candidates, OX knows the shop at that position (section 5). Without a matching purchase, the visit shows "Near: …" with the closest candidates.
- **No map is needed.** Map tiles would be a second network use with nothing to add to a list of names. Not proposed. (Later replaced for the home screen by `docs/places-map-design.md`.)

## 3. Full precision (replaces D3)

- **Swift (`mobile/modules/ox-location`):** `didVisit` writes `lat` and `lon` (degrees, as `Double`) to the inbox entry, in addition to `latE4` and `lonE4`. It keeps the in-progress and negative-accuracy filters.
- **Validation (`mobile/src/core/visits/visit.ts`):** `lat` must be finite, within ±90, and round to `latE4`; the same for `lon` (±180, `lonE4`). A mismatch fails with `INVALID_POSITION`. The E4 fields keep their current rules. An inbox entry written before this change has no `lat` and `lon`; it is stored rounded, as before. One without the other fails.
- **Payload:** the `VISIT` observation gains `"lat"` and `"lon"`, decimal strings exactly as JavaScript prints the `Double` (`String(lat)`). `lat_e4`, `lon_e4` and `accuracy_m` stay unchanged.
- **ID:** unchanged (`nameUuid('visit:' + arrival + ':' + departure + ':' + latE4 + ':' + lonE4)`), so a visit delivered twice is still stored once, and existing visits keep their IDs.
- **Existing visits** keep their rounded positions; nothing can recover the digits that were never stored.
- **Anchors and distances (V-2)** keep using the E4 integers, as `docs/visits-design.md` section 7 specifies. Full precision serves the shop lookup and the display.

## 4. Shop lookup

### 4.1 What is sent, to whom, when

| | |
| --- | --- |
| Recipient | Apple Maps, through MapKit on iOS. No other server, no OX server. |
| Payload | One position (`lat`, `lon`) and a search radius in metres. No time, no visit ID, no purchase, no name, no account. |
| API | `MKLocalPointsOfInterestRequest(center:radius:)` run by `MKLocalSearch`, filtered to shops and food and drink (section 4.3). |
| When | Once per new visit, after it is stored and only while visit recording is on. Not for visits stored before this change, and never from the fictional example. |
| How often | At most one request at a time, at least 10 seconds apart, at most 50 a day. A position whose E4 cell was already looked up in the last 30 days reuses that answer, so a person's usual places are asked about once a month at most. |
| On failure | Nothing is retried in a loop. The visit is tried again on the next daily check, at most 3 times, then left without candidates. |

Apple receives the positions of the person's visits, one by one, from their iPhone's network address. Apple can see that a device was at those points; it does not receive when, for how long, or what was bought. The Privacy Center and the visit sheet say exactly this (section 7).

### 4.2 Radius

`radius = clamp(accuracy_m, 30, 150)` metres. Below 30 m, MapKit returns too little; above 150 m, the answer is too broad to help, and no request is made. Stored visits are accurate to 100 m at most, so in practice this bound guards the check rather than the visits.

### 4.3 Categories

`MKPointOfInterestFilter(including:)` with: `.store`, `.foodMarket`, `.pharmacy`, `.bakery`, `.cafe`, `.restaurant`, `.brewery`, `.winery`, `.gasStation` and `.fitnessCenter`. The list is fixed in Swift; it is not configurable and not chosen by a model.

### 4.4 What is kept

For each visit, at most 5 candidates, nearest first, each with:

| Field | Value |
| --- | --- |
| `name` | `MKMapItem.name`, trimmed, at most 120 characters |
| `category` | the `MKPointOfInterestCategory` raw value |
| `distance_m` | whole metres from the visit's position to the candidate |

No address, phone number, URL or Apple place identifier is kept. The candidates are stored as one `VISIT_PLACES` observation that names its visit (`"visit_id"`), so deleting the visit deletes them (guardrail 8). Sensitivity `SENSITIVE`, like the visit. Retention follows the visit. No schema change: this is a new `sourceType` value, as `VISIT` was.

### 4.5 Privacy check before every request

The RFC Privacy Gate (`mobile/src/core/privacy/gate.ts`) has golden parity with the archived Kotlin reference, and its enums are frozen in `mobile/test/golden/privacy-gate.json`, which must not be edited. The lookup therefore gets its own deterministic check next to it, `mobile/src/core/privacy/place-lookup.ts`:

- **Typed request:** `{ purpose: 'PLACE_LOOKUP', destination: 'APPLE_MAPS', payload: 'VISIT_POSITION', lat, lon, radiusM }`, exactly these fields, with the full-precision position that is sent. Anything else is denied.
- **Allowed only when:** visit recording is on, memory is personal, the radius is within 30–150 m, the daily count is under 50, and the last request was at least 10 seconds ago.
- **Audit:** every decision, allowed or denied, is written to the existing local audit log with the reason. The position is not written to the audit row.
- **Default deny.** The native call takes the decision object and refuses to run without an `ALLOW`, as `ox-transport` does for lead delivery.

### 4.6 Native module

A new Swift Expo module, `mobile/modules/ox-places`, is the only code allowed to `import MapKit`. It exposes one async function, `nearbyShops(lat, lon, radiusM)`, returning the candidates of section 4.4. The scan in `scripts/check_mobile.py` keeps forbidding MapKit, `CLGeocoder`, `expo-location` and `react-native-maps` everywhere else; it allows `import MapKit` only in `mobile/modules/ox-places/ios/`. `CLGeocoder` stays forbidden everywhere.

## 5. Naming the shop at a visit

Deterministic, in `mobile/src/core/visits/`:

1. **Confirmed by a purchase:** an Apple Pay purchase made between the visit's arrival and departure (with 10 minutes' grace either side), whose normalized place name matches a candidate's normalized name (equal, or every significant word of one appearing in the other, as the chat's merchant match does). The visit is shown as at that shop.
2. **Otherwise:** shown as "Near: A, B" with the two nearest candidates, and "about N m" for the nearest. Never as "at A".
3. **No candidates:** shown with its time and duration only.

Clarified in L-3:
- **Apple Pay only:** purchases from bank text messages don't name a visit; their time is the message's arrival, as D5 found.
- **One shop only:** if purchases during a visit match two different candidates, the visit stays "Near …".
- **One name must cover the other:** "Alphamega Acropolis" matches "Alphamega" but not "Alphamega Hypermarket", which has a different extra word. That keeps uncertainty rather than guessing.
- **Computed when shown, never stored:** deleting the purchase, the visit or its candidates un-names the visit at once.

Nothing here changes routines, missed-purchase detection or merchant resolution; those stay as `docs/visits-design.md` decided (guardrail 2). A model never chooses between candidates.

## 6. Where it shows

A **Recent visits** card in the visit sheet (`mobile/src/app/visit-setup.tsx`), newest first, at most 20: the shop line from section 5, the day and time, and how long the person stayed. A visit can be deleted from there. The place-detail Visits card of V-2 uses the same lines.

## 7. Disclosure

Replace the visit sheet's "What OX never does" card and the Privacy Center's Visits text with:

> OX keeps the position iOS reports for each visit on this iPhone. To name the shops nearby, OX sends that one position, and nothing else, to Apple Maps. Apple can see your iPhone was near that point; it doesn't learn when, for how long or what you bought. OX never sends a position anywhere else. Visits are deleted after a year, or whenever you choose.

Since 6 November 2026 both shorten it. The visit sheet's **Name nearby shops** card and the Privacy Center's **Name nearby shops** row show a switch and one visible line:

> Sends one position per visit, and nothing else, to Apple Maps. Never when, how long or what you bought.

The rest sits one tap away: under **Details** on the visit sheet ("Apple can see your iPhone was near that point. OX keeps each position on this iPhone and sends it nowhere else." and the retention), and under **What Apple sees, what OX keeps** in the Privacy Center.

A **Name nearby shops** setting, on by default (P3), sits under it as a list-row switch. Owner decision, 6 November 2026 ("use switches, per HIG"): on/off settings are list-row switches, label on the left and switch on the right, with their one line under them (HIG Toggles: "Use the switch style only in a list row, where the row gives context"). This replaces the earlier **Stop naming shops** / **Name nearby shops** button. Turning it off stops all lookups at once; candidates already stored stay until their visit is deleted.

## 8. Testing

- Unit tests for the full-precision validation, the payload, the lookup check (every deny reason, the rate limits, the cell cache) and the naming rules of section 5.
- `check_mobile.py` tests: MapKit allowed in `ox-places`, refused anywhere else.
- On the iPhone: a real visit stores full precision, a lookup returns candidates, and a visit with an Apple Pay purchase is named after the shop.

## 9. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| P1 | Store each visit's full-precision position, replacing D3 | Yes, as you asked; the E4 fields stay for IDs and anchors |
| P2 | Send one visit position at a time to Apple Maps to find nearby shops (sections 4.1–4.6) | Yes, with the limits, the separate check and the audit row. **Extended** on 6 November 2026 by `docs/key-places-design.md` (K1): a second purpose, landmarks near each anchor |
| P3 | Look up every new visit automatically, rather than only when you tap a visit | Automatic, with **Name nearby shops** to turn it off; tap-only sends less but you'd have to ask each time |
| P4 | Name a visit's shop only when an Apple Pay purchase confirms it; otherwise "Near: …" | Yes; it keeps uncertainty (guardrail 7) |
| P5 | No map display | Yes; a list of names is enough and maps would be another network use. **Replaced** on 6 November 2026 by `docs/places-map-design.md` (G1): home shows an Apple map of anchored places |
| P6 | Record P1–P5 in AGENTS.md guardrails 1 and 5 as an owner decision, and mark D3 replaced in `docs/visits-design.md` | Yes |

## 10. Phases

- **L-1:** P1 (full precision) and the Recent visits card with times and durations. No network.
- **L-2:** `ox-places`, the lookup check, `VISIT_PLACES` storage, the "Near: …" lines and the switch.
- **L-3:** naming confirmed by a purchase (section 5).
