# Home map of places: design amendment

Status: **Approved by the owner on 6 November 2026** (decisions G1–G5, all as recommended) and implemented in the PR that adds this document. This amends `docs/place-lookup-design.md` (decision P5, "no map display") and AGENTS.md guardrails 1 and 5. It is the source of truth for the home map; `docs/visits-design.md` and `docs/place-lookup-design.md` stay the source of truth for visits and the shop lookup.

Written against: `main` at `1d93ac7` (after PR #50).

## 1. What the owner asked for

> The places on the home screen that show as a list is not very user friendly. I prefer to have a map which shows the places visited; this map will be clickable and will allow you to go into each place's page.

When asked, the owner chose an Apple street map over a map drawn without the network, and to keep a short list under the map for places OX can't yet position.

## 2. What changes

- **Home** shows a map of the places OX knows the position of, with one pin per place. Tapping a pin opens that place.
- **Below the map**, "Not on the map yet" lists the other places as before, with one line saying why: OX pins a place once the person has paid there with Apple Pay during two visits (the anchor of `docs/visits-design.md`, section 7.3).
- **Without any positioned place**, with the map off, in the fictional example, or when the check denies, home is the list exactly as before.

## 3. The map

- **Position of a place:** its anchor, the median of the visits during its Apple Pay purchases, in the stored E4 integers (about 10 m). `PlaceVisits` gains `latE4` and `lonE4` (`mobile/src/core/visits/place.ts`). Nothing new is computed or stored; deleting a visit or a purchase moves or removes the pin at the next reload, as the place's visit counts already do (guardrail 8).
- **Native view:** `OxPlacesMapView` in `mobile/modules/ox-places/ios/`, an `MKMapView` with:
  - no points of interest (`pointOfInterestFilter = .excludingAll`), muted emphasis, flat, no traffic;
  - no user location, compass, pitch or rotation; no search, Look Around, directions or geocoding;
  - monochrome markers: ink colour with the place's initial, as OX's monograms.
- **Gated in Swift too:** the `MKMapView` is created only after the JavaScript check's `ALLOW` decision reaches the view and while **Show the map** is on. Before that, or when either changes to off, the map view is removed, which stops every tile request.
- **Tap:** a pin sends its merchant ID back to JavaScript, which opens `/relationship/[merchantId]`. VoiceOver reads each pin's name, with the hint "Opens this place".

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

- **Visit recording** gets a **Map** card: "Show the map · On/Off", the text below, and **Hide the map** / **Show the map**.
  > Home shows your places on an Apple map once OX knows where they are. To draw the map, iOS loads map images from Apple for the area on screen, so Apple can see roughly which area you're looking at. Your places are pinned on this iPhone; their names and visits are never sent.
- **The Privacy Center**'s Visits card says the same in one sentence and shows "map on/off".
- The switch is on by default (G3) and stored like **Name nearby shops** (`ox.places.map.off` in `UserDefaults`).

## 6. Scan

`scripts/check_mobile.py` keeps forbidding `import MapKit` everywhere except two files: `OxPlacesModule.swift` (the shop lookup) and `OxPlacesMapView.swift` (this map). `CLGeocoder`, `expo-location` and `react-native-maps` stay forbidden.

## 7. Testing

- Unit tests: the check's allow and every deny reason (`map-display.test.ts`), the once-a-day audit and the fail-closed path (`data/map-display.test.ts`), and the anchor position on `PlaceVisits` (`place.test.ts`).
- Simulator build: the native view compiles in the app.
- On the iPhone: home shows pins for anchored places, a pin opens its place, and **Hide the map** brings the list back.

## 8. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| G1 | Show an Apple map on home, replacing P5's "no map display" | Yes, as asked |
| G2 | Pin a place only at its anchor (two Apple Pay purchases during visits), and list the rest under the map | Yes; no position is guessed (guardrail 7) |
| G3 | **Show the map** on by default, with a switch in Visit recording | Yes, like Name nearby shops |
| G4 | No points of interest, search, user location or geocoding on the map | Yes; only tiles are fetched |
| G5 | Record G1–G4 in AGENTS.md guardrails 1 and 5 as an owner decision, and mark P5 replaced in `docs/place-lookup-design.md` | Yes |

**Owner decision, 6 November 2026:** G1 to G5 approved as recommended.
