# Key places: design proposal

Status: **Approved by the owner on 6 November 2026** (K1–K7, all as recommended). Being built in phases K-1 to K-4 (section 12). It amends `docs/place-lookup-design.md` (decision P2 widens to a second purpose) and AGENTS.md guardrails 1 and 5, as P1–P6 did.

Written against: `main` at `eee26f1` (after PR #65).

## 1. What the owner asked for

> Can our model derive somehow the "Why" meaning is there a reason why the user uses specific merchants, does it have something close to the shop, maybe it would be nice if we identify key places that the user interacts. For example Zorbas Hod 1 I know for a fact that is inside the University of Cyprus therefore the user must have something to do with the University of Cyprus.

Two ideas are in this request:

1. **Key places.** These are larger places, such as a university or an airport, that several of the person's shops sit near. OX would name them and group the shops under them: "University of Cyprus: Zorbas Hod 1 and 2 other places."
2. **The why.** This is a reason the person keeps going to those shops: "you have something to do with the University of Cyprus."

The first is a fact about places. The second is a conclusion about the person. This design treats the two differently.

## 2. What this can and cannot do

- **The model cannot know it.** The OX model (1.2B parameters) and the system model have no reliable map of Cyprus. If either said "Zorbas Hod 1 is at the University of Cyprus", it would be guessing, and guardrail 7 forbids stating a guess as fact. The knowledge has to come from map data. That means Apple Maps, through the same MapKit lookup OX already uses to name shops.
- **"Near", not "inside".** Apple Maps returns a landmark as one point, not as its outline. A campus point can be several hundred metres from a café on the same campus. OX can say a place is *near* University of Cyprus within a fixed distance. It cannot know that the place is *inside* it.
- **Only places where the person buys.** OX deletes visits that match no purchase after 30 days (decision D4). So key places come from the person's shops, not from everywhere they spend time. Finding places where the person never buys anything would mean keeping more location history and sending more positions to Apple. That is not proposed (section 10).
- **A conclusion about the person is the person's to confirm.** "You study or work at the university" could be wrong. Perhaps the café is simply on the way, or a friend works there. It can also be sensitive. OX asks, and stores only what the person answers (section 6).

## 3. Overview

1. **Landmark lookup.** Once a place has a position, OX asks Apple Maps once for landmarks near it (section 4). The position is the place's anchor (`docs/visits-design.md`, section 7.3), or, while it has none, the one visit made during an Apple Pay purchase there: the same position the home map pins approximately (`docs/places-map-design.md`, decision G6). **Owner decision, 6 November 2026:** one paid visit is enough, so a place with two purchases during one long stay (Zorbas Hod 1) is looked up without waiting for a second visit. Wherever this note says "anchor" for key places, it means this position.
2. **Linking.** Fixed rules link a place to a landmark when the place is close enough to it and to no other landmark (section 5).
3. **Key place.** A landmark becomes a key place when enough of the person's places or purchases are linked to it (section 5.3).
4. **Question.** For a key place, OX asks the person one neutral question. Only a yes becomes a fact about the person (section 6).

Every step is deterministic. The model only words what the rules decided (section 7).

## 4. Landmark lookup

### 4.1 What is sent, to whom, when

| | |
| --- | --- |
| Recipient | Apple Maps, through MapKit on iOS. No other server. |
| Payload | The place's anchor, rounded to 4 decimals (about 10 m, the E4 integers `docs/visits-design.md` uses for anchors), and a fixed radius of 1,500 m. No time, no visit, no purchase, no place name, no account. |
| API | `MKLocalPointsOfInterestRequest(center:radius:)` run by `MKLocalSearch`, filtered to the landmark categories of section 4.2. |
| When | Once per anchor. A new anchor, or one that has moved to another E4 cell, is looked up again. Only while visit recording and **Find key places** (section 8) are on. Never for the fictional example. |
| How often | At most 10 a day, at least 10 seconds apart, one at a time. A cell already looked up in the last 90 days reuses that answer. |
| On failure | The lookup is retried on the next daily check, at most 3 times. After that the anchor stays without landmarks. |

Since 10 November 2026 a place's anchor may be a pin the person placed themselves (`docs/places-map-design.md`, decision G7); it is looked up exactly as any anchor, with nothing added to the request.

This sends less than the shop lookup does today: one rounded position per place, once, instead of one exact position per visit. Apple learns that a device asked about a point. Because OX already sends the visit positions near that point, Apple learns nothing it couldn't already see.

### 4.2 Categories

An allowlist, fixed in Swift, neither configurable nor chosen by a model: `.university`, `.airport`, `.stadium` and `.conventionCenter`.

The allowlist leaves landmarks that reveal health, beliefs or children out without listing them. Hospitals, police stations and schools are never looked up. MapKit has no places-of-worship category, so places of worship can't be returned either. A new category needs an owner decision, like the shop categories of `docs/place-lookup-design.md` section 4.3.

### 4.3 What is kept

For each anchor cell, at most 10 landmarks, nearest first, each with (10 rather than 5 since 6 November 2026: one campus can return five departments):

| Field | Value |
| --- | --- |
| `name` | `MKMapItem.name`, trimmed, at most 120 characters |
| `category` | the `MKPointOfInterestCategory` raw value |
| `lat_e4`, `lon_e4` | the landmark's point, rounded to 4 decimals |

They are stored as one `PLACE_LANDMARKS` observation that names its cell (`"cell": "<latE4>:<lonE4>"`), with sensitivity `SENSITIVE`. Like `VISIT_PLACES`, this is a new `sourceType` value, so there is no schema change. When no live anchor uses a cell any more, the daily check deletes its observation (guardrail 8). "Delete all visits" deletes all of them.

### 4.4 Privacy check

A new deterministic check sits next to the shop check: `mobile/src/core/privacy/landmark-lookup.ts`. It mirrors `place-lookup.ts`. The RFC Privacy Gate stays untouched, because its golden fixtures are frozen.

- **Typed request:** exactly `{ purpose: 'LANDMARK_LOOKUP', destination: 'APPLE_MAPS', payload: 'PLACE_ANCHOR', latE4, lonE4, radiusM }`. Anything else is denied.
- **Allowed only when:** memory is personal, visit recording is on, **Find key places** is on, `radiusM` is 1,500, the daily count is under 10, and the last lookup was at least 10 seconds ago.
- **Audit:** every decision is written to the local audit log with its reason. The position is not written.
- **Default deny.** `ox-places` gains `nearbyLandmarks(decision, latE4, lonE4)`, which refuses to run without an `ALLOW`. MapKit stays allowed only in `mobile/modules/ox-places/ios/`, and `CLGeocoder` stays forbidden everywhere.

## 5. Linking, in `mobile/src/core/visits/landmarks.ts`

Pure TypeScript with fixed thresholds and no model, computed when read from live observations, as anchors are. Nothing derived is stored, so deleting a purchase, a visit or a lookup changes the result at once.

### 5.1 Policy

```ts
export const KEY_PLACE_POLICY = {
  // A place links to a landmark only within this distance of the landmark's point.
  linkRadiusM: { university: 800, airport: 1_500, stadium: 300, conventionCenter: 300 },
  // The nearest landmark wins only if the next is at least this much farther away.
  linkDominance: 1.5,
  minPlaces: 2,     // a key place has at least 2 linked places...
  minPurchases: 6,  // ...or one linked place with at least 6 purchases
} as const;
```

The radii follow how large each kind of landmark usually is. A campus point can be far from its edge; a stadium's is not.

### 5.2 Linking a place

For a place with an anchor and stored landmarks:

1. Keep the landmarks whose name says what they are: it must contain a word for its category, in English or Greek (university, college, institute, faculty, department, school, campus, πανεπιστήμιο…; airport, αεροδρόμιο; stadium, arena, sport, γήπεδο, στάδιο; convention, conference, expo, συνεδρ…). Apple Maps files some shops and addresses under these categories ("nailscy" as a university), and those are dropped rather than guessed. *(Added 6 November 2026.)*
2. Keep those within their category's `linkRadiusM` of the anchor.
3. **Sites** *(added 6 November 2026)*: starting from the nearest, landmarks of the same category within `siteRadiusM` (university 300 m, airport 1,500 m, stadium and convention centre 150 m) of it are one site. A site stands at its nearest landmark's point and goes by the longest run of at least two words that two of its landmarks share and that says what it is, else by its nearest landmark's name. Apple returned five departments near Zorbas Hod 1 ("MBA Program, University of Cyprus", "University of Cyprus Department of Physics"…); together they are the site "University of Cyprus".
4. None left: the place has no landmark.
5. If the second-nearest site is closer than `linkDominance` × the nearest's distance, the result is `Unknown('AMBIGUOUS')` and the place has no landmark. An example is a café between a university and a stadium.
6. Otherwise the place links to the nearest site.

A place with neither an anchor nor exactly one paid visit never links. With two or more paid visits that disagree (no anchor because they are scattered or ambiguous), its position is not known well enough (guardrail 7).

### 5.3 Key places

Places are grouped by site: the same name and category within the category's `linkRadiusM`, so places nearest different departments of one campus join one key place. Its ID is the site's name, category and point on a 0.01° grid. A group is a key place when it has at least `minPlaces` places, or a single place with at least `minPurchases` purchases. Its output lists the landmark, the linked places, their total purchases, the last purchase and the `observationIds` behind all of it.

## 6. The question and the answer

### 6.1 What OX shows

As built in phase K-3, after the owner's review: OX asks in the conversation, as a message, and the person replies with one tap. There is no card on home and no answer buttons on any page.

- **OX asks in the chat.** For a key place due to be asked, the state appends an OX message to the conversation (kind `QUESTION`, topic `key-place-question:<id>:<round>`, tied to the key place's evidence): "You often buy near University of Cyprus. Do you spend time there?"
- **The person replies with one tap.** At the end of the conversation, on the person's side, three suggested replies wait in their own words: "Yes, I do", "No" and "Not now". Each is drawn as the outline of the bubble it becomes, not as an app button. A tap gives one haptic (light impact for Yes, selection for the others) and calls `answerKeyPlace`, fixed rules and never the model. In the same step the state appends the person's reply as their message and OX's acknowledgement as its next one: "Thanks. I'll remember University of Cyprus as a place you spend time.", "Thanks. I won't ask about University of Cyprus again." or "All right. I'll ask another time." The replies fade out in 150 ms. The person's message rises 8 pt as it fades in (220 ms, strong ease-out, on the UI thread), and OX's follows 240 ms later. With Reduce Motion, messages only fade. While a question is open, the chat's other suggestions step aside, and the chat opens without the keyboard so the replies show.
- **The OX orb and its badge.** Home's Ask OX bar is now one glass orb, 60 pt, centred at the bottom above the home indicator, in the spirit of Siri's. A tap opens the conversation, with the keyboard up unless OX is waiting for a reply. The surface is Liquid Glass (a solid card before iOS 26). Behind it is a soft glow of the theme's ink, grey in light mode and white in dark: the static shadow of a disc, only scaled and faded, never an animated blur. The glow breathes once every 6 s and brightens on press, while the orb scales to 0.96 and springs back. With Reduce Motion the glow holds still and a press only dims the orb. While OX has an open question, Apple's notification badge sits on the orb's top-trailing edge: system red, white count. This is the owner's one exception to the monochrome rule. VoiceOver reads "Ask OX, OX has a question".
- **On the map,** a key place is a soft ring around its landmark, sized to hold its places' pins (their farthest pin plus 80 m, at least 150 m), with the landmark's name. Drawn while OX asks about it and after a Yes, never after a No. Tapping the name opens the key place's page. The map's VoiceOver label names the key places it shows.
- **On a place's page,** for any linked place: one quiet line under its name, "Near University of Cyprus" (", a place you spend time" after a Yes). It states a fact about the place, not about the person. When the landmark is a key place, the line ends in › and opens it, which is also the way there without the map or with VoiceOver.
- **The key place's page** (`/key-place/[id]`) is for information only: the landmark's letter in a ring and its name, then the answer ("A place you spend time", "You said you don't spend time here") or, unanswered, "Near 2 of your places · 14 purchases". While OX's question is open, a quiet line, "OX asked about this in the chat ›", opens the conversation. Then its places, each opening its own page, and, once answered, **Forget this**. After forgetting, OX asks again in the chat only after a newer purchase nearby (section 6.2).
- **Settings:** **Find key places** is a list-row switch with the line of section 8, in the visit sheet and in the Privacy Center's Visits section. **Delete key places** appears under it once the switch is on or a key place exists, and asks before deleting.

The question is deliberately neutral. It doesn't ask "Do you study or work there?". The person may have any reason, and the reason is theirs to keep.

### 6.2 What is stored

- **Yes:** a `KEY_PLACE_CONFIRMED` observation with the landmark's name, category and E4 point. OX may now say "University of Cyprus, a place you spend time" and group the places under it.
- **No:** a `KEY_PLACE_DECLINED` observation. That key place is never asked about again, and the "Near …" lines stay.
- **Not now:** a `KEY_PLACE_HIDDEN` observation, which works like `PLACE_HIDDEN` for new places: OX asks again only after a purchase at a linked place newer than the dismissal.

Each answer is an observation, so it can be deleted like any other. A key place's page shows the answer with **Forget this**. Deleting the answer deletes the fact, and nothing derived from it remains (guardrail 8). Forgetting then behaves like **Not now**, so OX doesn't ask again straight away: in one step it deletes the `KEY_PLACE_CONFIRMED` or `KEY_PLACE_DECLINED` observation and records a `KEY_PLACE_HIDDEN` from that moment, and OX asks again only after a purchase at a linked place newer than the forgetting. The dismissal is not a fact about the person, and **Delete key places** deletes it too.

**In the chat (owner decision, 6 November 2026).** OX asks the question in the conversation instead of on home, and the person answers by tapping a suggested reply. The question is a fixed OX message ("You often buy near University of Cyprus. Do you spend time there?"), added once for each round of asking: first, then again after each Not now or Forget this. It is tied to the places, anchors and purchases behind the key place, so deleting any of them deletes it. It is also removed whenever its key place no longer exists. An answer adds the person's reply and a fixed acknowledgement, both tied to the answer's observation, so forgetting the answer or **Delete key places** removes them. A Yes or No replaces an earlier Yes or No, but each Not now is kept, so its exchange stays in the chat. The Ask OX badge counts the questions still waiting for an answer. No model is involved in any of these messages. If the key place later disappears because its places lose their anchors, the confirmation stays but shows no places. The person can delete it.

## 7. The model's part

- **Facts:** `factsFor` in `mobile/src/core/agent/ox.ts` gains one line per key place.
  - Confirmed: "University of Cyprus: a place you said you spend time. Nearby: Zorbas Hod 1, Coffee Lab."
  - Not confirmed: "Zorbas Hod 1 is near University of Cyprus." It says nothing about the person.
  - No distances, positions or times.
  - A confirmed key place's line names only the places OX was given for that answer, so the answer may name them; a key place none of them is near gives no line. Declined and unanswered key places give only the "near" lines. Each place appears in one line at most.
- **Instructions:** OX's system instructions gain: "Never guess why someone goes somewhere, or what they do there. Say only what the facts say." The model may word the facts. It may not add a role ("student", "staff").
- **Validation:** as built (K-4), answer validation gains one cheap check, `addsReason` in `ox.ts`. When the facts contain a key place line, an answer is refused if it uses a role or affiliation word that the facts don't contain: student, study, staff, employee, employed, professor, lecturer, teach, class, lecture, degree, exam, "you work at" or "you work there", "you live", "you stay". Generic words ("after work", "a trip", "a flight", "a match") are left alone, since they tie the person to no key place and refusing them would refuse ordinary answers. Place names are blanked first, as for routine claims. A refused answer falls back to the deterministic composer, which costs little; an invented reason shown as fact would cost more, so the check refuses even a hedged mention ("I don't know if you study there"). It can't detect every invented reason, so the rule also lives in the instructions, and the facts give the model nothing to build a reason on. Without a key place line in the facts the check doesn't run, so answers about places without landmarks are unchanged.
- **Evaluation:** the evaluation set (`mobile/src/eval/cases.ts`) gains a fifth memory, Campus, with a confirmed, an unanswered and a declined key place and 10 questions that invite a reason or role. Model check counts the raw replies that add one ("Answers adding a reason for a key place").
- **No model in the rules:** the model never links a place, chooses a landmark or decides a key place (guardrail 2).

## 8. Disclosure and settings

A **Find key places** switch sits in the visit sheet and in the Privacy Center's Visits section, as a list-row switch like **Name nearby shops**, with one line under it:

> Sends each place's rounded position, once, to Apple Maps to find a university, airport, stadium or convention centre nearby. Never when, how long or what you bought.

It is **off** until the person turns it on. This lookup has a new purpose, so the consent given for naming shops doesn't cover it (guardrail 10). Turning it off stops lookups at once. **Delete key places** deletes every `PLACE_LANDMARKS` and answer observation.

## 9. Egress

Key places and answers are personal memory. They never enter a lead payload or a campaign rule, and they never go to any destination other than the lookup of section 4. The lead summary is already fixed text built from one place (`mobile/src/core/leads`). A test pins that a confirmed key place changes no lead summary.

## 10. Not proposed

- **Places where the person never buys.** Finding these needs visits kept beyond D4 and more positions sent to Apple. Each would be a separate decision.
- **A time pattern** ("mostly weekday mornings"). The core computes weekdays in UTC, and the golden fixtures freeze that. A local-time pattern needs its own small design.
- **Outlines from other map data.** Bundling campus boundaries for "inside" would be a new data source to keep current.

## 11. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| K1 | Look up landmarks near each place's anchor (section 4), a second purpose for the Apple Maps lookup | Yes, once per anchor, rounded, with its own check and audit. **Widened** on 6 November 2026: also the one paid visit of a place without an anchor (section 3) |
| K2 | Landmark categories: university, airport, stadium, convention centre | Yes; an allowlist keeps health, beliefs and children out |
| K3 | Link by fixed distances per category, "near" and never "inside", and leave places between two landmarks unlinked (section 5) | Yes (guardrail 7) |
| K4 | Ask one neutral question for a key place, and store only the person's answer (section 6) | Yes; OX never states a reason on its own |
| K5 | The model words the facts, never adds a reason or role (section 7) | Yes |
| K6 | **Find key places** off until the person turns it on | Yes; shop naming's consent doesn't cover a new purpose (guardrail 10) |
| K7 | Record K1–K6 in AGENTS.md guardrails 1 and 5 as an owner decision, and note in `docs/place-lookup-design.md` that P2 has a second purpose | Yes |

The owner approved K1–K7 on 6 November 2026, and asked that key places not be shown as the usual card, and that the person can answer without typing anything. Section 6.1 is therefore a starting point; the frontend records the final presentation there.

## 12. Phases

- **K-1 (backend):** `landmark-lookup.ts` with tests, `nearbyLandmarks` in `ox-places`, `PLACE_LANDMARKS` storage and its deletion, the switch, and the `check_mobile.py` tests.
- **K-2 (backend):** `landmarks.ts` linking and key places, the answer observations, and the egress test.
- **K-3 (frontend):** the "Near …" line, the home question card, the key place's page with **Forget this**, and the disclosure text.
- **K-4 (ai-engineer):** the facts line, the instruction, and evaluation cases checking that OX never adds a reason.
- **On the iPhone:** Zorbas Hod 1, once anchored, shows "Near University of Cyprus". With a second linked place, the question appears, and **Yes**, **No** and **Forget this** behave as described.
