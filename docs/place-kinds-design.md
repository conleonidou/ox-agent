# Place kinds and known names: design proposal

Status: **Proposal, awaiting the owner's decisions** (section 9). Nothing here is built.

Written against: `main` at `9a3904b` (after PR #70).

## 1. What the owner asked for

> This purchase here has been done to a petrol station, do we have any way to identify the nature/type of place that the purchase has been done. For example this says Coral, which might be the name of the company used for payments to the card machine, I know for a fact that the petrol station there is Shell.

There are two separate questions here:

1. **Kind.** What sort of place is it (petrol station, pharmacy, supermarket, café)?
2. **Known name.** What do people call it? A card terminal often carries the operator's name ("Coral - Ps54"), not the brand on the sign ("Shell").

## 2. What the data shows

On the owner's iPhone, the €20 Coral payment on Saturday 7 November at 13:05 fell inside a 47-minute visit that iOS had placed within 3 m. For that visit, the existing shop lookup (`docs/place-lookup-design.md`) asked Apple Maps for shops within 30 m. It got back three shops: "ANNITA'S STUDIO Boutique Miniatures", "Mental Vault" and "BoomToys". No petrol station was among them. Apple places a petrol station at one point on its forecourt, and that point was further than 30 m away.

What follows from this:

- **The nearby shops can't be relied on for the kind.** A rule "the kind of the nearest shop" would have called Coral a toy store. Even the stricter rule "every shop nearby has the same kind" would have called it a store.
- **The name on the card is often enough by itself.** "Coral" is a fuel company. "Pharmacy" in "Kypros Savvides Pharmacy" says pharmacy. A short fixed list of well-known names and words would recognise most of the owner's places with no lookup at all.
- **The known name can't come from the lookup either.** "Shell" never appeared. Only the person knows it reliably, so OX asks once (section 5).

As far as the author knows, Coral Energy operates the Shell-branded stations in Cyprus. That is why the terminal says Coral and the sign says Shell. This is not something OX should state as fact. If the operator changed, a fixed "Coral means Shell" rule would quietly become wrong. So OX doesn't hold that rule. It asks.

## 3. Overview

1. **Kind from the name** (section 4.1). A fixed local list of chain names and words gives a place its kind: Coral → petrol station, "… Pharmacy" → pharmacy, Alphamega → supermarket.
2. **Kind from nearby shops, only as a fallback** (section 4.2). This applies when the name gives nothing and the place's paid visits agree.
3. **Known name, only from the person** (section 5). For a place whose kind is known but whose card name is a code, OX asks in the chat: "What's Coral - Ps54 called on the sign?" The person taps one of the brands for that kind, or Skip. Nothing is typed unless they choose to.
4. **Shown quietly** (section 6). The kind replaces the letter in the place's circle with an SF Symbol and adds a word under the name. A known name becomes the title, with the card name under it.

Every step is deterministic, local and needs no new network request. The model is not involved.

## 4. Kind

### 4.1 From the name (primary)

`placeKind(displayName)` in `mobile/src/core/merchants/kinds.ts` is pure TypeScript with a fixed table, checked into the repository and reviewed like code. It is not downloaded, and a model doesn't fill it in.

| Kind | Chain names (whole words, case and accents ignored) | Words |
| --- | --- | --- |
| `fuel` | Coral, Shell, Esso, EKO, Petrolina, AG Petrolina, Agip, TotalEnergies, Total, BP, Staroil | petrol, fuel, gas station, πρατήριο, καύσιμα |
| `pharmacy` | — | pharmacy, pharmacie, φαρμακείο |
| `supermarket` | Alphamega, Sklavenitis, Σκλαβενίτης, Lidl, Metro, Carrefour, Papantoniou, Athienitis | supermarket, υπεραγορά |
| `cafe` | Costa, Starbucks, Coffee Island, Gloria Jean's | café, cafe, coffee, espresso, καφέ |
| `bakery` | Zorbas | bakery, φούρνος, αρτοποιείο |
| `restaurant` | — | restaurant, taverna, ταβέρνα, grill |
| `clothing` | Mothercare, Zara, H&M, Bershka, Pull&Bear | boutique |

Rules:

- **Exact matching.** A chain name must match whole words, so "Shell" doesn't match "Shellfish". A word like "Pharmacy" must appear as a word.
- **No guessing on a conflict.** If the name matches two kinds, the place gets no kind (guardrail 7).
- **Table changes are code changes.** Each entry is tested. Adding one is a pull request, never a server update.

Against the owner's places today, the table gives: Coral - Ps54 → fuel, Kypros Savvides Pharmacy → pharmacy, Alphamega Acropolis → supermarket, Zorbas Hod 1 and Zorbas Plati → bakery, Ipanema Espresso → café (from "espresso"), Mothercare → clothing. All Organic and Leathermaster LTD → none.

### 4.2 From nearby shops (fallback)

The shop lookup already stores, for each visit, up to 5 shops within the visit's accuracy, each with its MapKit category. A place with no kind from its name gets a kind from these only when all of the following hold:

- it has at least two paid visits (Apple Pay during the visit);
- for each of them, every stored shop has the same kind, after mapping the MapKit categories: `.gasStation` → fuel, `.pharmacy` → pharmacy, `.foodMarket` → supermarket, `.cafe` → café, `.bakery` → bakery, `.restaurant` → restaurant;
- the visits agree with each other.

`.store` maps to nothing, because it is too broad. In the Coral case the shops were all `.store`, so this rule gives nothing, rather than "store". Rules this strict rarely fire. Their only job is to avoid a wrong answer.

### 4.3 Storage

A kind is computed whenever the place is read, from its name and its stored lookups. It is never stored, so deleting purchases or visits changes it at once (guardrail 8). It does **not** write `merchants.category`, because the merchant resolver scores categories and its behaviour is frozen by the golden fixtures.

## 5. Known name

### 5.1 When OX asks

Only for a place whose kind is `fuel` and whose name matched a chain name that operates stations of other brands. For now that is just Coral. Most places' card names are already the names people use, so OX doesn't ask about them.

The question is asked once per place, in the chat like the key place question, with the same red badge on the OX orb:

> What's Coral - Ps54 called on the sign?

The suggested replies are the fuel brands from the table ("Shell", "EKO", "Esso", "Petrolina", "AG Petrolina", "Total", "BP") plus **Skip**, shown as one-tap reply chips. In the chat as built, three reply chips fit on one line. With eight, they wrap onto lines of chips, and the frontend decides how. No typing is needed. A "Something else" chip opens the keyboard, for the rare brand not on the list, and that text is validated as a name (letters, digits, spaces, at most 40 characters).

### 5.2 What is stored

- **A brand:** a `PLACE_NAME_CONFIRMED` observation tied to the merchant, with the name and when it was given. The place's title becomes "Shell", with "Coral - Ps54 on your card" under it. The merchant's name, aliases and resolution are unchanged, so new Coral purchases still resolve to this place.
- **Skip:** a `PLACE_NAME_DECLINED` observation. OX doesn't ask again for this place.
- **Removal:** the place page has **Use the card name**, which deletes the confirmation. Deleting the place, or "Same place as…", deletes or moves it with the place (guardrail 8).

The known name never goes to merchants and never enters a lead summary (guardrail 4). A test checks this, as one does for key places.

## 6. Where it shows

- **Place row and page:** the kind's SF Symbol in the circle instead of the letter. For example, `fuelpump` for fuel, `cross.case` for pharmacy, `cart` for supermarket, `cup.and.saucer` for café, `birthday.cake` or `basket` for bakery, `fork.knife` for restaurant, `tshirt` for clothing. The frontend chooses with `/apple-hig`. A place without a kind keeps its letter.
- **Under the name:** one quiet word, "Petrol station", next to "Just started" or the routine line.
- **OX's facts** (`factsFor`): "Coral - Ps54 (Shell, a petrol station)". The model may say it. As with key places, it may not add why the person goes there.

## 7. What this does not do

- **No new lookup.** No wider search radius for petrol stations, and no lookup by brand. A wider search would send the same position for a new purpose and would need its own decision.
- **No model guessing kinds.** A small model would confidently call "Leathermaster LTD" anything.
- **No "Coral means Shell" rule.** Section 2 explains why.

## 8. Testing

- Tests for the table: every row, whole-word matching, conflicts giving no kind, Greek and accented names, and the owner's places from section 4.1.
- Tests for the nearby-shop fallback: the Coral case gives nothing, two agreeing pharmacy visits give pharmacy, and visits that disagree give nothing.
- Tests for the known name: asked only for Coral, once; a reply chip stores it; Skip stops further asks; deletion propagates; lead summaries are unchanged.
- **On the iPhone:** Coral - Ps54 shows the fuel pump and "Petrol station", OX asks once in the chat, and tapping Shell retitles the place.

## 9. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| T1 | Give places a kind from a fixed local table of chain names and words (section 4.1) | Yes; offline, reviewable, right for most of your places today |
| T2 | Use nearby shops only as a strict fallback: two agreeing paid visits, `.store` ignored (section 4.2) | Yes; it would have mislabelled Coral otherwise |
| T3 | Ask for the name on the sign only for fuel operators that run other brands' stations (Coral for now), once, in the chat, with one-tap brand chips and Skip (section 5) | Yes |
| T4 | Show the kind as an SF Symbol and one word; show a confirmed name as the title with the card name under it (section 6) | Yes |
| T5 | No wider lookup, no model guessing and no "Coral means Shell" rule (section 7) | Yes |

## 10. Phases

- **T-1 (backend):** `kinds.ts` with the table and tests, the fallback in `mobile/src/core/visits`, the known-name observations, the chat question and its badge entry, and the egress test.
- **T-2 (frontend):** the symbols and the kind word on rows and the place page, the brand chips in the chat, and **Use the card name**. Checked in the Simulator with the fictional example, which gets a fictional fuel place.
- **T-3 (ai-engineer):** the facts line and evaluation cases.

The chain names in section 4.1 are a starting list written from general knowledge. The owner should check them against the places actually in use before T-1 is merged.
