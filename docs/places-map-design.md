# Home map of places: design amendment

Status: **Approved by the owner on 6 November 2026** (decisions G1–G5 as recommended; G6 later the same day, replacing G2's two-visit rule) and implemented in the PR that adds this document. This amends `docs/place-lookup-design.md` (decision P5, "no map display") and AGENTS.md guardrails 1 and 5. It is the source of truth for the home map; `docs/visits-design.md` and `docs/place-lookup-design.md` stay the source of truth for visits and the shop lookup.

Written against: `main` at `1d93ac7` (after PR #50).

## 1. What the owner asked for

> The places on the home screen that show as a list is not very user friendly. I prefer to have a map which shows the places visited; this map will be clickable and will allow you to go into each place's page.

When asked, the owner chose an Apple street map over a map drawn without the network, and to keep a short list under the map for places OX can't yet position.

## 2. What changes

- **Home** shows a map of the places OX knows the position of, with one pin per place. Tapping a pin opens that place.
- **Below the map**, "Not on the map yet" lists the other places as before, with one line saying why: OX pins a place once the person has paid there with Apple Pay during a recorded visit.
- **Without any positioned place**, with the map off, in the fictional example, or when the check denies, home is the list exactly as before.

## 3. The map

- **Position of a place** (`placePins` in `mobile/src/core/visits/place.ts`), in the stored E4 integers (about 10 m):
  - **The person's (G7):** a place whose pin the person moved is pinned there, exactly, over everything below (section 9).
  - **Exact:** a place with an anchor (`docs/visits-design.md`, section 7.3: two Apple Pay purchases during visits close together) is pinned at the anchor.
  - **Approximate (G6):** a place with exactly one visit during its Apple Pay purchases (several purchases in one visit count once) is pinned at that visit. The pin is grey instead of ink, VoiceOver reads "Approximate location", and the place page shows a **Location · Approximate** card naming the visit's day and time and saying a second visit confirms it.
  - **None:** no paid visit, or paid visits that disagree (scattered or ambiguous, section 7.3). Conflicting evidence is never turned into a pin (guardrail 7).
  - The approximate pin uses the same purchase-to-visit match as anchors (section 7.2). It doesn't wait for Apple Maps to name the shop: the bank or Apple Pay name of a place often differs from Apple's ("Zorbas Hod 1"), so that check would rarely pass.
  - Computed from live observations on every reload and never stored: deleting the purchase or the visit removes or moves the pin (guardrail 8). Pins don't change routines, missed purchases, merchant resolution or the place's visit counts, which still need the anchor.
- **Native view:** `OxPlacesMapView` in `mobile/modules/ox-places/ios/`, an `MKMapView` with:
  - no points of interest (`pointOfInterestFilter = .excludingAll`), muted emphasis, flat, no traffic;
  - no user location, compass, pitch or rotation; no search (except the person's own typed search in the Move pin picker, G8, section 10), Look Around, directions or geocoding;
  - monochrome markers: ink colour with the place's initial, as OX's monograms.
- **Gated in Swift too:** the `MKMapView` is created only after the JavaScript check's `ALLOW` decision reaches the view and while **Show the map** is on. Before that, or when either changes to off, the map view is removed, which stops every tile request.
- **Tap:** a pin sends its merchant ID back to JavaScript, which opens `/relationship/[merchantId]`. VoiceOver reads each pin's name, with the hint "Opens this place".
- **Key place rings (owner decision on key places, 6 November 2026; `docs/key-places-design.md`):** the view takes a `rings` prop, `{ id, latE4, lonE4, radiusM, label }[]`, with the key place's ID, its landmark's E4 point, a radius in metres (at most 5 km) and its name. Each is drawn on the device as a subtle monochrome `MKCircle` overlay (a thin ink line at 35 % over a 5 % fill) with its name as a small secondary-colour label at the ring's top edge. Tapping the label sends the key place's ID back as `onRingPress`, and VoiceOver reads the name with the hint "Opens this key place". Rings are drawn from local values only, behind the same `ALLOW` and **Show the map** switch as the pins; no request is made for them beyond the map tiles already shown.

## 4. What leaves the phone, and the check

| | |
| --- | --- |
| Recipient | Apple, through MapKit's map tiles on iOS. No other server. |
| Payload | Whatever iOS's map view requests for the area on screen: map images for that region. OX sends no position, name, time or visit itself; the pins are drawn on the iPhone. |
| What Apple can infer | Roughly which area the person looks at, which is usually where their places are. |
| When | While home shows the map. |

A deterministic check sits beside the RFC Privacy Gate, as the place lookup's does (`mobile/src/core/privacy/map-display.ts`):

- **Typed request:** `{ purpose: 'MAP_DISPLAY', destination: 'APPLE_MAPS', payload: 'MAP_REGION' }`, exactly these fields. Anything else is denied.
- **Allowed only when:** memory is personal, **Show the map** is on and at least one place has a position. Default deny.
- **Audit:** each decision is written to the local egress audit with no position or place (`mobile/src/data/map-display.ts`). Home is drawn many times a day, so a given decision and reason is written at most once every 24 hours. If the audit can't be written, the decision is `DENY` with `AUDIT_UNAVAILABLE` (fail closed).

## 5. Disclosure and the switch

- **Visit recording** gets a **Map** card: a **Show the map** switch row, one visible line under it, and a **What Apple sees** disclosure. Owner decision, 6 November 2026 ("use switches, per HIG"): on/off settings are list-row switches, label on the left and switch on the right, with their one line under them (HIG Toggles: "Use the switch style only in a list row, where the row gives context"). This replaces the earlier **Hide the map** / **Show the map** button.
  > Loads map images from Apple for the area on screen. Your places' names and visits are never sent.

  Under **What Apple sees**:
  > Home shows your places on an Apple map once OX knows where they are. Apple can see roughly which area you're looking at. Your places are pinned on this iPhone.
- **The Privacy Center**'s Visits card has a **Map** row, On or Off, with one line:
  > Loads map images from Apple for the area on screen. Your places are pinned on this iPhone.

  What Apple can see (roughly which area the map shows) and that names and visits are never sent sit under its **What Apple sees, what OX keeps** disclosure.
- The switch is on by default (G3), shown as a list-row switch in Visit recording and in the Privacy Center's Visits card, and stored like **Name nearby shops** (`ox.places.map.off` in `UserDefaults`).

## 6. Scan

`scripts/check_mobile.py` keeps forbidding `import MapKit` everywhere except two files: `OxPlacesModule.swift` (the shop lookup, the landmark lookup and the pin search of G8) and `OxPlacesMapView.swift` (this map). `CLGeocoder`, `expo-location` and `react-native-maps` stay forbidden.

## 7. Testing

- Unit tests: the check's allow and every deny reason (`map-display.test.ts`), the once-a-day audit and the fail-closed path (`data/map-display.test.ts`), and the pin rules: exact, approximate, one visit with two purchases, no paid visit, scattered visits and deletion (`place.test.ts`, `data/visits.test.ts`).
- Simulator build: the native view compiles in the app.
- On the iPhone: home shows pins for anchored places, a pin opens its place, and turning **Show the map** off brings the list back.

## 8. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| G1 | Show an Apple map on home, replacing P5's "no map display" | Yes, as asked |
| G2 | Pin a place only at its anchor (two Apple Pay purchases during visits), and list the rest under the map | Yes; no position is guessed (guardrail 7). **Replaced by G6** for the pin; the list under the map stays |
| G3 | **Show the map** on by default, with a switch in Visit recording | Yes, like Name nearby shops |
| G4 | No points of interest, search, user location or geocoding on the map | Yes; only tiles are fetched. **Narrowed by G8:** no search except the person's own typed search in the Move pin picker |
| G5 | Record G1–G4 in AGENTS.md guardrails 1 and 5 as an owner decision, and mark P5 replaced in `docs/place-lookup-design.md` | Yes |
| G6 | Pin a place approximately after one Apple Pay purchase during a visit, shown grey and marked approximate on its page; replaces G2's two-visit rule for the map only | Yes, so the map isn't empty for weeks; scattered evidence still gets no pin |
| G7 | The person may move a place's pin themselves; that pin is the place's anchor (section 9). Merged places share one location | Owner's own decision, 10 November 2026 |
| G8 | The Move pin picker may have a search bar: the person's typed words and the area the map shows go to Apple Maps when they tap Search, behind an audited `PLACE_SEARCH` check; OX keeps neither the words nor the results and never fills the box in (section 10) | Owner's own decision, 10 November 2026 |

**Owner decision, 6 November 2026:** G1 to G5 approved as recommended. G6 approved later the same day, after the first install showed no place had two paid visits yet.

## 9. A pin the person places (G7)

**Owner decision, 10 November 2026:** the person may move a place's pin themselves when it is wrong, and merged places must share one location.

- **Stored:** one `PLACE_PIN` observation per place, on the iPhone only: the place, the latitude and longitude rounded to 4 decimals before storage (the E4 integers visits use, about 10 m) and when it was set. Sensitivity `SENSITIVE`. A new `sourceType` value, so no schema change (`mobile/src/core/visits/user-pin.ts`, `mobile/src/data/place-pins.ts`). Moving the pin again replaces the record.
- **It is the anchor:** `placePins` shows it as an exact pin with `source: 'person'` (OX's own are `'ox'`) and `setAtMillis`. Visits within 100 m of it count as visits there (`docs/visits-design.md`, section 7.4), a visit near it is kept past 30 days, and the "Not on the map yet" line doesn't apply.
- **It overrides** OX's anchor and OX's approximate pin for that place, and pins a place OX could not (no paid visit, scattered visits, bank messages only). **Use OX's pin** deletes it; the place returns to OX's pin, or to none.
- **Unchanged:** routines, missed purchases and merchant resolution never read it (`docs/visits-design.md`, D-decisions).
- **Deletion (guardrail 8):** the pin holds only while its place has a live purchase. When the last one goes (**Not mine**, or forgetting a place), the pin stops applying at once and its record is deleted. **Same place as…**: the kept place's own pin wins; otherwise the merged place's pin moves to it. **Delete all visits** leaves it: it is the person's statement about a place, not a recorded visit.
- **Merged places:** anchors and pins are computed from live purchases on every read, so after **Same place as…** the kept place's position comes from the paid visits of both: an anchor when they agree, no pin and the "too far apart" line when they don't. Nothing else about a place's position is stored under a place.
- **Lookups:** no new request type. The only existing lookup that uses a place's position is the landmark lookup (`LANDMARK_LOOKUP`, `docs/key-places-design.md`, section 4), which sends one rounded position per place: that may now be the person's pin, behind the same check, audit, limits and **Find key places** switch. The shop lookup (`PLACE_LOOKUP`) sends visit positions only and never a pin.
- **Picker:** `OxPlacesPinPickerView` in `mobile/modules/ox-places/ios/OxPlacesMapView.swift`. The person moves the map under a marker fixed at its centre; when the map comes to rest the view reports the point under the marker, already rounded to E4. The marker lifts 10 pt while the map moves and settles when it rests (not with Reduce Motion), from the map's own two events. It is made by the same code as the home map (tiles only: no points of interest, user location or geocoding, and no search of its own, G4; the person's typed search is section 10), behind the same `MAP_DISPLAY` decision and **Show the map** switch, and sends the chosen point nowhere. It opens on the place's pin (the person's, OX's, or its one paid visit), else on the middle of the other places' pins (`pinPickerStart`). With no pinned place at all the check denies (`NO_PINS`) and the picker can't open: OX never uses the iPhone's own position to open a map.

## 10. Search in the Move pin picker (G8)

**Owner decision, 10 November 2026:** the Move pin picker may have a search bar. This narrows "no search" in G4 and G7 to "no search except the person's own typed search in the Move pin picker".

| | |
| --- | --- |
| Recipient | Apple, through MapKit's `MKLocalSearch` on iOS. No other server. |
| Payload | The words the person typed, trimmed, and the area the picker's map shows made coarse: its centre rounded to 2 decimals (about 1.1 km) and its width widened to one of 5, 20, 100 or 400 km. Nothing else: no purchase, visit, pin or place name of OX's unless the person typed it, and never the iPhone's own position. |
| When | Only when the person taps Search on the keyboard. Never as they type, and OX never fills the box in. |
| Kept | Nothing. Neither the words nor the results are stored, cached or logged, in JavaScript or in Swift. Only the pin the person then places is stored, as in section 9. |

- **Check** (`mobile/src/core/privacy/place-search.ts`), beside the RFC Privacy Gate like the other Apple Maps checks. Typed request: `{ purpose: 'PLACE_SEARCH', destination: 'APPLE_MAPS', payload: 'TYPED_QUERY_AND_MAP_REGION', query, latE2, lonE2, spanM }`, exactly these fields. Default deny. Allowed only when, in this order: the request is exactly that shape (`INVALID_REQUEST`), memory is personal (`NOT_PERSONAL`), **Show the map** is on (`MAP_OFF`), the map-display check allows the map (`MAP_NOT_SHOWN`), the trimmed words aren't empty (`EMPTY_QUERY`) or longer than 80 characters (`QUERY_TOO_LONG`), fewer than 30 searches were allowed in the last 24 hours (`DAILY_LIMIT`) and the last was at least 2 seconds ago (`TOO_SOON`).
- **Audit** (`mobile/src/data/pin-search.ts`): every decision, allowed or denied, is one row in the local egress audit with the columns every row has (when, `PLACE_SEARCH`, `APPLE_MAPS`, `TYPED_QUERY_AND_MAP_REGION`, the decision and its reason). The row never holds the words, the area or a result. The allowed rows are the rate limit. If the row can't be written the search is denied (`AUDIT_UNAVAILABLE`) before any request.
- **Native** (`searchPlaces` in `mobile/modules/ox-places/ios/OxPlacesModule.swift`): checks the `ALLOW`, the switch and the bounds again, then one `MKLocalSearch` with the words as a natural-language query, the coarse region and result types address and point of interest. It answers with at most 8 `{ title, subtitle, latE4, lonE4 }`, points rounded to 4 decimals natively, in Apple Maps' order. No user location, no `CLGeocoder`, nothing cached; a new search cancels the one in flight.
- **State:** `searchForPin(query, region)` on `useLifeGraph()` resolves with `{ results }`, `{ denied: reason }` or `{ failed: true }` and stores nothing.
- **Picker:** picking a result gives `PinPickerView` a new `start` (the result's point, a width, and a raised `seq` so the same result can be picked again). The person then fine-tunes by dragging, and Done stores the point under the marker as before. `onCentreChange` also reports `spanM`, the width the map shows, which is the area a search is of.
- **Scan:** no new file may import MapKit; the search lives in `OxPlacesModule.swift`, already one of the two allowed files.
- **Tests:** the check's allow and every deny reason and the coarse request (`place-search.test.ts`), result validation (`core/visits/pin-search.test.ts`), and with a fake native module the audit row without the words, the limits, denial before any request and the fail-closed path (`data/pin-search.test.ts`).
