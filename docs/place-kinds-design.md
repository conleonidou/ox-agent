# Understanding places: design proposal

Status: **Proposal, awaiting the owner's decisions** (section 10). Nothing here is built. This replaces an earlier draft that used a fixed table of chain names. The owner rejected that draft: "we are trying to build an intelligent agent here not fixed sets of rules for every case".

Written against: `main` at `9a3904b` (after PR #70).

## 1. What the owner asked for

> This purchase here has been done to a petrol station, do we have any way to identify the nature/type of place that the purchase has been done. For example this says Coral, which might be the name of the company used for payments to the card machine, I know for a fact that the petrol station there is Shell.

> Coral should not strictly adhere to a petrol station this is the wrong thinking here, we are trying to build an intelligent agent here not fixed sets of rules for every case.

OX should understand what a place is: its kind, and the name people know it by. It should get there by reasoning over everything it has seen, and get better as the person answers it. It should not depend on a hand-written rule for every merchant.

## 2. What the data shows

On the owner's iPhone, the €20 Coral payment on Saturday 7 November at 13:05 fell inside a 47-minute visit, located within 3 m. The shop lookup (`docs/place-lookup-design.md`) found three shops within 30 m: a miniatures boutique, "Mental Vault" and "BoomToys". It found no petrol station.

What this shows:

- **No single signal is enough.** The card name hints at fuel. The nearby shops suggest a shopping street. The visit lasted 47 minutes, too long for a fuel stop. The amount is round, as fuel often is. A useful answer weighs all of these: perhaps "a petrol station on a shopping street", or "not sure". A rule that reads only one of them is wrong in one case or another.
- **Uncertainty is the normal case.** Even a much better model would often be unsure about a place it has seen once. So OX has to be able to say "probably" and to ask, and it learns from the answers.
- **Some knowledge only the person has.** No lookup returned "Shell". The person knows it, so OX asks.

## 3. How OX reasons about a place

```
evidence pack (deterministic, local)  →  the OX model proposes  →  checks (deterministic)  →  shown as "probably …" or asked
                                                         ↑                                                          ↓
                                       the person's earlier answers  ←———————————  one-tap answers in the chat
```

### 3.1 Evidence pack

For each place, `placeEvidence(placeId)` in `mobile/src/core/places/evidence.ts` (pure TypeScript) gathers what OX already holds on the iPhone, each item with a short key:

| Key | Evidence |
| --- | --- |
| `name` | the name on the card or bank message ("Coral - Ps54") |
| `amounts` | the purchase amounts and currency ("20.00 EUR") |
| `times` | local weekday and hour of each purchase ("Sat 13:05") |
| `stays` | how long each paid visit lasted ("47 min") |
| `nearby` | the shop names and Apple Maps categories near each paid visit ("BoomToys, store, 25 m") |
| `landmark` | a linked key place, if any ("near University of Cyprus") |
| `similar` | up to 5 of the person's own places they have already described, with the answer they gave ("Kypros Savvides Pharmacy: pharmacy, you said") |

The pack holds no coordinates and no dates beyond weekday and hour. It is built when the place gains evidence, not on a timer.

### 3.2 The proposal

The OX model, or the system model, which receives the same instructions, gets the pack and returns a structured proposal through guided generation, as it already does for bank messages (`proposePurchase`):

```ts
type PlaceProposal = {
  kind: PlaceKind | 'unsure';     // from a broad, fixed vocabulary: fuel, supermarket, pharmacy, cafe, bakery,
                                  // restaurant, bar, clothing, electronics, home, health, beauty, sport,
                                  // transport, parking, entertainment, education, services, other
  confidence: 'low' | 'medium' | 'high';
  because: string[];              // evidence keys the proposal rests on, e.g. ["name", "amounts"]
  knownAs: string;                // a name the person might know it by, or empty
};
```

The vocabulary is the language OX uses to describe places, not a list of answers. OX never decides "Coral is fuel" from a table. The model reasons from the pack each time, and its reasoning improves as `similar` fills with the person's answers.

### 3.3 Checks (deterministic)

A proposal counts only after `validatePlaceProposal(proposal, pack)` in `mobile/src/core/places/`:

- `kind` must be in the vocabulary or `unsure`;
- every key in `because` must exist in the pack, so a proposal can't rest on evidence OX doesn't have;
- `knownAs` must be under 40 characters, letters, digits and spaces. It is **only ever a question**, never shown as a fact, because nothing on the iPhone can verify it.

A proposal that fails a check is dropped, and the place stays "not sure". This follows guardrail 2's pattern for bank messages: the model proposes, deterministic checks decide what counts, and the person confirms.

### 3.4 What is stored

Each accepted proposal is a `PLACE_PROPOSAL` observation tied to the evidence it used (provenance), stored at reduced confidence. New evidence for the place, such as a new purchase, visit or answer, replaces the proposal. Deleting the evidence deletes it (guardrail 8). A proposal never writes `merchants.category`, because the resolver scores categories and the golden fixtures freeze it.

## 4. Showing it and asking

As built in phase U-3 (`mobile/src/components/place-replies.tsx`, `place-mark.tsx`, `app/chat.tsx`, `app/index.tsx`, `app/relationship/[merchantId].tsx`):

| Proposal | What the person sees |
| --- | --- |
| `high`, never answered | "Probably a petrol station" leading the place's line, with the kind's SF Symbol in the circle; only once the 5% gate has passed (until then it is asked, like the rest) |
| `medium` or `low` | Nothing on the place yet. OX asks in the chat (below) |
| `unsure` | Nothing. OX asks only once the place has at least 2 purchases, so a one-off doesn't trigger a question |
| answered by the person | The kind's SF Symbol in the circle in place of the letter, and the kind, without "probably", leading the line under the name: "Petrol station · Learning · 1 of about 3 purchases" |

The symbols are SF Symbols (`expo-symbols`, owner approval 9 November 2026), outline as HIG SF Symbols advises for lists: `fuelpump`, `cart`, `cross.case`, `cup.and.saucer`, `birthday.cake`, `fork.knife`, `wineglass`, `tshirt`, `laptopcomputer`, `sofa`, `stethoscope`, `scissors`, `dumbbell`, `bus`, `parkingsign`, `ticket`, `graduationcap` and `wrench.and.screwdriver`. `other` keeps the letter and shows no word.

**In the chat**, through the same flow, reply style and red badge as key places. OX asks at most one place question at a time, and never alongside a key place question, so questions never pile up:

> I think Coral - Ps54 is a petrol station. Is it?

The one-tap replies sit on the person's side, each the outline of the bubble it becomes: **Yes**, **No, it's…** and **Not sure**.

- **No, it's…** fills in and opens the kind chips beside it: the three likeliest kinds ("a supermarket", "a café", "a pharmacy", so the reply reads "No, it's a supermarket"), then "something else" (`other`). Tapping it again closes them. Nothing is typed. The model gives one kind; the other two are the kinds the person has given for other places, most used first, then the vocabulary in its fixed order.
- Without a guess (`unsure`) OX asks "What kind of place is Coral - Ps54?" and the chips show at once ("A supermarket" … "Something else"), followed by **Not sure**.
- If `knownAs` is set, the answer is followed by "What's it called on the sign?", with chips for `knownAs`, the card name, **Skip** and **Something else**. For Coral, the model may well propose "Shell" here. **Something else** hands the message field over ("Name on the sign", up to 40 characters); that is the only typing anywhere in this flow. The name is checked by the same fixed rule state applies (`placeName`: letters, digits, spaces and ' & . -); an invalid one stays in the field with "Use letters, digits and spaces, up to 40." Choosing the card name stores no name.
- One haptic per answer: a light impact for a kind or a name, the selection tick for **Not sure** and **Skip**; none for opening the chips. The rows only fade (200 ms in, 150 ms out), so Reduce Motion changes nothing, and VoiceOver hears "Choose what it is" when the chips open.

**Answers are facts.** Yes, a chosen kind, or a chosen name is a `PLACE_DESCRIBED` observation. The place shows it plainly. A name the person gives becomes the title, on home and on the place page, with "Coral - Ps54 on your card" under it on the page. The answer also feeds `similar` for every later proposal, which is how OX learns the person's world: confirm one Coral as fuel, and the next Coral is proposed with that example in view. On the place page, under the header and only once there is an answer, **Use the card name** (after a name) drops the name, and **Forget this** deletes the kind and the name; OX asks again only after newer evidence. While the question is open, the page shows "OX asked about this in the chat ›".

## 5. What OX says

`factsFor` gains:

- "Coral - Ps54: a petrol station (you said), known as Shell", for an answered place;
- "Coral - Ps54: probably a petrol station", for a `high` proposal;
- nothing, for a low-confidence proposal.

The key places rule applies here too: the model may say what a place is, never why the person goes there.

## 6. Without the model

Guardrail 12 says OX must work without the model. With the model unavailable, places get no proposals and stay exactly as they are today, and the person's earlier answers still show. No fixed table steps in to replace the model's judgement.

## 7. Privacy

- The pack and the proposal never leave the iPhone. The model runs on the device.
- No new lookup, and nothing new is sent to Apple.
- Answers and proposals never go to merchants or into a lead summary (guardrail 4). A test checks this.

## 8. Measuring whether it is any good

A small model's world knowledge is limited, and the quality has to be measured, not assumed:

- `mobile/src/eval` gains a set of places with packs and the right answers. It covers Cypriot chains, card codes like "Coral - Ps54", one-off purchases, shopping-street visits, and Greek names.
- The Model check screen reports how often each kind is right, how often the model says `unsure`, and how often a `high` proposal is wrong. A wrong `high` is the error that matters, because it is shown without asking.
- **Gate:** a `high` proposal is shown without asking only if the measured wrong-`high` rate is under 5%. Otherwise every proposal becomes a question until a better model or better instructions get it there. The bank-message work uses the same approach.

## 9. What this does not do

- No fixed table of chains or words, in any form.
- No wider or new lookup. If the evaluation shows that nearby shops are often missing, a wider search is a separate decision.
- No Google Maps (discussed 9 November 2026: per-request billing, an API key with no server to hold it, limits on storing results, and positions sent to an advertiser).

## 10. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| U1 | The OX model proposes a place's kind and a known name from a local evidence pack, as structured output (section 3) | Yes; an owner decision extending guardrail 2's propose-then-validate pattern from bank messages to place understanding |
| U2 | Deterministic checks: the vocabulary, evidence keys that exist, and `knownAs` only ever a question (section 3.3) | Yes |
| U3 | Show `high` proposals as "probably …", ask about the rest in the chat, one place at a time, with one-tap answers (section 4) | Yes, subject to the 5% gate (U5) |
| U4 | The person's answers are facts and teach later proposals (section 4) | Yes |
| U5 | Gate unasked `high` proposals on a measured wrong-`high` rate under 5% (section 8) | Yes |
| U6 | Withdraw the fixed-table draft; no tables of chains or words (section 9) | Yes |

## 11. Phases

- **U-1 (ai-engineer):**
  - the proposal instructions and guided-generation type in `mobile/modules/ox-model`;
  - `validatePlaceProposal`;
  - the evaluation set;
  - a Model check run on the iPhone, to set the gate.
- **U-2 (backend):**
  - `placeEvidence`;
  - the proposal and answer observations with provenance and deletion;
  - re-proposing when evidence changes;
  - the chat question and its badge;
  - the egress test.
- **U-3 (frontend):**
  - "probably …" and the kind symbols;
  - the chat replies with kind and name chips;
  - **Use the card name** and **Forget this**.

  To be shown in the Simulator with a fictional place before it goes on the iPhone.
