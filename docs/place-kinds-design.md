# Understanding places: design proposal

Status: **Approved by the owner on 9 November 2026** (U1–U6, all as recommended). Being built in phases U-1 to U-3 (section 11). This replaces an earlier draft that used a fixed table of chain names. The owner rejected that draft: "we are trying to build an intelligent agent here not fixed sets of rules for every case".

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

The OX model, or the system model, which receives the same instructions, gets the pack and returns a structured proposal. Since PR #72 the OX model runs through MLX's `ChatSession`, which has no guided generation, so the proposal is asked for as one line of JSON in the shape below and parsed by fixed rules; anything that doesn't parse counts as no proposal. This is the same propose-then-validate pattern as bank messages:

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

As built in U-1 (`mobile/src/core/agent/places.ts`): both backends get `PLACE_INSTRUCTIONS` (OX's voice, each kind with a few words of meaning, "unsure" encouraged, never why the person goes there) through the plain `respond` path, with the pack's own lines as the prompt. `parsePlaceProposal` takes the last `{…}` in the reply after any `</think>`, so words, a code fence or leftover reasoning around it don't matter, but the object must have exactly the four fields, of the right types and words (case and spaces aside). `proposePlace(model, pack)` runs both steps and the checks below, and never throws.

**Thinking first (owner decision, 9 November 2026).** Place proposals run in the background and aren't time-sensitive, so the OX model may reason before it answers, with no reasoning budget. `proposePlace` calls `respond` with `{ think: true }`, and `mobile/modules/ox-model` then:

- renders LFM3's template with `enable_thinking: true`;
- samples as LFM3's model card recommends for reasoning (temperature 1.0, top-p 0.95, top-k 20, no repetition penalty), with the same fixed seed, so the same evidence gives the same proposal;
- stops only at a safety ceiling the healthy case never reaches: 8,192 tokens or 5 minutes. A thought cut off there gives no answer, so the place stays "not sure";
- keeps the answer after the last `</think>`, as before, and runs one request at a time with every other call.

**The person comes first.** A thinking-first request is background work. Any other request (a chat answer, the Home briefing, a bank message) cancels it, whether it is running or still queued, and runs at once. Generation stops within a token: the module checks for cancellation after every event, and ending the stream cancels MLX's own token loop. A stopped proposal fails with `ERR_MODEL_CANCELLED`, which `proposePlace` passes on as `ModelCancelledError`. The runner then stores nothing, doesn't count it, and asks again on its next run. Proposals also wait while the chat is open.

The system model has no thinking switch and ignores the option. Chat answers, the Home briefing and bank messages are unchanged (thinking off, 160 tokens, 15 seconds). To keep a backlog from heating the phone, at most `MAX_PLACE_PROPOSALS_PER_DAY` (5) places are proposed per local day; the rest wait for the next day (`placeProposalsLeftToday`, used by `proposePlaces` in `mobile/src/state/memory.ts`). Both the asks made since the app started and the proposals stored today count, so restarting the app doesn't reopen the day's allowance; only asks the model gave no valid proposal for are forgotten on a restart.

### 3.3 Checks (deterministic)

A proposal counts only after `validatePlaceProposal(proposal, pack)` in `mobile/src/core/agent/places.ts`:

- `kind` must be in the vocabulary or `unsure`;
- every key in `because` must exist in the pack, with lines, so a proposal can't rest on evidence OX doesn't have; a kind other than `unsure` must rest on at least one key;
- `knownAs` must be at most 40 characters, letters, digits and spaces (and `&`, `'` and `-`, as in "Marks & Spencer"), and not the card name again; otherwise it becomes empty and the rest of the proposal still counts. It is **only ever a question**, never shown as a fact, because nothing on the iPhone can verify it.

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

- **No, it's…** fills in and opens the kind chips beside it: the three likeliest kinds ("a supermarket", "a café", "a pharmacy", so the reply reads "No, it's a supermarket"), then "something else". Tapping **No, it's…** again closes them. Nothing needs typing. The three are the kinds the person has given for other places, most used first, then the vocabulary in its fixed order, never the kind OX guessed.
- **"something else" opens the full list** (10 November 2026). It is replaced by every other kind in the vocabulary's order (`moreKindChoices`), so with the three every kind can be chosen, ending with "none of these", which stores `other` ("I'll remember Coral - Ps54 isn't any of those"). Before this, "something else" stored `other` at once, so a kind outside the three, such as a school, could not be chosen at all.
- Without a guess (`unsure`) OX asks "What kind of place is Coral - Ps54?" and the chips show at once ("A supermarket" … "Something else"), followed by **Not sure**.
- If `knownAs` is set, the answer is followed by "What's it called on the sign?", with chips for `knownAs`, the card name, **Skip** and **Something else**. For Coral, the model may well propose "Shell" here. **Something else** hands the message field over ("Name on the sign", up to 40 characters); that is the only typing anywhere in this flow. The name is checked by the same fixed rule state applies (`placeName`: letters, digits, spaces and ' & . -); an invalid one stays in the field with "Use letters, digits and spaces, up to 40." Choosing the card name stores no name.
- One haptic per answer: a light impact for a kind or a name, the selection tick for **Not sure** and **Skip**; none for opening the chips or the full list. VoiceOver hears "Showing every kind" when the full list opens. The rows only fade (200 ms in, 150 ms out), so Reduce Motion changes nothing, and VoiceOver hears "Choose what it is" when the chips open.

**Answers are facts.** Yes, a chosen kind, or a chosen name is a `PLACE_DESCRIBED` observation. The place shows it plainly. A name the person gives becomes the title, on home and on the place page, with "Coral - Ps54 on your card" under it on the page. The answer also feeds `similar` for every later proposal, which is how OX learns the person's world: confirm one Coral as fuel, and the next Coral is proposed with that example in view. On the place page, under the header and only once there is an answer, **Use the card name** (after a name) drops the name, and **Forget this** deletes the kind and the name; OX asks again only after newer evidence. While the question is open, the page shows "OX asked about this in the chat ›".

### 4.1 What the person types about a place

Added 10 November 2026, after the owner typed "Private Kindergarten Kids is a Kids School" on the iPhone. That sentence went to the model as a question, the model replied "I see that Private Kindergarten Kids is a kids school…", and nothing was recorded. OX appeared to know something it had not stored.

A sentence like that is the person's own answer, so fixed rules read it before any model is asked (`readPlaceStatement` in `mobile/src/core/places/statement.ts`, called from the chat's send path through `tellPlace` in `mobile/src/state/memory.ts`). The model never sees it, never decides a kind and never stores one (guardrails 2 and 6).

**What counts as a statement.** The text must:

- name exactly one known place by its full name, the card name or the name the person gave it, and say "X is a …" (also "X was …", "No, X is actually a …", "X is a bakery, not a café"); or
- say "it's a …", "that is a …" or "this is a …" while one place is in view: the place of the list OX is offering (below), else of the open place question, else the place OX acknowledged an answer about in its last line, while that line is still the last thing in the chat.

A question (any "?"), a denial ("isn't a café"), two places, a name anywhere else in the sentence, or anything else is not a statement and goes to OX as a question, as before (guardrail 7).

**The words.** What follows "is a" is matched, whole, against a fixed list of everyday English names for each kind (`KIND_WORDS`), after folding case, accents and apostrophes and dropping a describing word in front ("private", "public", "local", "small", "kids", "children's"):

| Kind | Words (besides its own label) |
| --- | --- |
| `fuel` | petrol station, gas station, fuel station, filling station, service station, charging station |
| `supermarket` | supermarket, grocery store, grocery shop, grocery, grocer, greengrocer, mini market, minimarket, convenience store, hypermarket |
| `pharmacy` | pharmacy, chemist, chemists, drugstore, drug store |
| `cafe` | café, coffee shop, coffeeshop, coffee house, coffee place, tea room |
| `bakery` | bakery, baker, bakers, pastry shop, patisserie, cake shop |
| `restaurant` | restaurant, taverna, tavern, takeaway, take away, diner, eatery, pizzeria, bistro, steakhouse, fast food place, fast food restaurant |
| `bar` | bar, pub, wine bar, cocktail bar, nightclub |
| `clothing` | clothes shop, clothes store, clothing shop, clothing store, shoe shop, shoe store, boutique, fashion store |
| `electronics` | electronics shop, electronics store, phone shop, phone store, computer shop, computer store |
| `home` | home goods shop, home goods store, homeware shop, furniture shop, furniture store, hardware shop, hardware store, diy store, garden centre, garden center |
| `health` | health practice, doctor, doctors, doctor's, gp, dentist, clinic, hospital, medical centre, medical center, optician, opticians, physiotherapist, physio |
| `beauty` | beauty salon, salon, hair salon, hairdresser, hairdressers, barber, barbers, barber shop, barbershop, nail salon, spa |
| `sport` | sports place, gym, fitness centre, fitness center, sports centre, sports center, sports club, sports shop, swimming pool, yoga studio, pilates studio |
| `transport` | transport service, taxi, taxi company, bus, bus company, train, airline, ferry, metro, car rental, car hire |
| `parking` | car park, parking, parking lot, parking garage, car parking, parking meter |
| `entertainment` | entertainment venue, cinema, movie theater, movie theatre, theatre, theater, museum, arcade, bowling alley, concert hall, amusement park, zoo |
| `education` | place of education, school, kids school, kindergarten, nursery, nursery school, preschool, pre-school, daycare, day care, primary school, secondary school, high school, language school, university, college, tutoring, tutoring centre, tutoring center, tutor |
| `services` | service, bank, post office, laundry, laundrette, dry cleaner, dry cleaners, car wash, mechanic, repair shop, tailor, locksmith, phone company, insurance company, courier |

Each word belongs to one kind (a test checks it). `other` has no words. English only.

This list is not the table decision U6 withdrew. That table mapped merchants and chains to kinds ("Coral is fuel"), so OX decided what a place is. This one maps the person's own words to OX's vocabulary, and is applied only to what the person says a place is, never to a card name, a shop name or anything a lookup returned. **For the owner to confirm:** guardrail 2 in `AGENTS.md` says "only the person's one-tap answers become facts" and "No fixed tables of chains or words". A typed answer is still the person's own, and these words classify no place, but the guardrail's wording predates both and should be confirmed or amended by the owner.

**What happens.**

| The sentence | OX |
| --- | --- |
| names a kind on the list | Records it exactly as a chip does (`PlaceChat.answerKind`): a `PLACE_DESCRIBED` observation that replaces the person's earlier kind for the place, `other` included, and closes the place's open kind question. The person's sentence is their bubble; OX's reply is the chips' fixed line, "Thanks. I'll remember Private Kindergarten Kids as a place of education." Both are tied to the answer, so deleting it deletes them (guardrail 8). With no question open, the new answer takes the place of the earlier one under the question that one answered, so the chat keeps the question and shows one answer. |
| is "X is a …" with a short phrase (up to four words) that names no kind | Records nothing and replies with a fixed line: "I can only remember a place as one of the kinds on my list. Which one is X?", with the kind chips under it (the three likeliest, "Something else" for the rest, **Not sure**). A chip records the kind like any chip; **Not sure** changes nothing ("All right. I'll leave it as it is."). If the place's own kind question is already open, its replies stay the ones to tap. The offered list is not stored: it lasts until an answer, the person's next message, or the app closing. Never for "it's a …", which is too often about something else ("it's a shame"), nor after "a bit", "a lot", "a great" and the like. |
| anything else | Goes to OX as a question, as before. |

Not covered: a reply typed into a notification still goes straight to OX as a question (`AgentNotifications.onReply`). The check in section 5 keeps OX from confirming a kind there too.

## 5. What OX says

`factsFor` gains:

- "Coral - Ps54: a petrol station (you said), known as Shell", for an answered place;
- "Coral - Ps54: probably a petrol station", for a `high` proposal;
- nothing, for a low-confidence proposal.

The key places rule applies here too: the model may say what a place is, never why the person goes there.

**OX never confirms a kind it didn't store** (10 November 2026). `validateAnswer` refuses an answer that gives a place a kind its facts don't hold (`claimsUnstoredKind` in `mobile/src/core/agent/ox.ts`), and OX then gives its own fixed answer. It looks only right after a place's name ("X is a …", "X as a …", "X, a …", with a/an/the/your), reads the kind with the words of section 4.1, and compares it with that place's fact line: "a place of education (you said)" or "probably a café". A sentence that doubts or denies it before the name ("I don't know whether X is a school") passes. So "Private Kindergarten Kids is a kids school" is refused while the place is stored as `other` or as nothing, and passes once the person has recorded education.

## 6. Without the model

Guardrail 12 says OX must work without the model. With the model unavailable, places get no proposals and stay exactly as they are today, and the person's earlier answers still show. No fixed table steps in to replace the model's judgement.

## 7. Privacy

- The pack and the proposal never leave the iPhone. The model runs on the device.
- No new lookup, and nothing new is sent to Apple.
- Answers and proposals never go to merchants or into a lead summary (guardrail 4). A test checks this.

## 8. Measuring whether it is any good

A small model's world knowledge is limited, and the quality has to be measured, not assumed:

- `mobile/src/eval/places.ts` holds 42 made-up packs with the kinds that count as right. It covers Cypriot chains, card codes like "Coral - Ps54" (with the toy shops and the 47-minute stay), one-off purchases, shopping-street visits, Greek names, and places whose `similar` lines carry the person's earlier answers. Where the evidence can't tell, only `unsure` is right.
- The Model check screen runs them through `proposePlace` and reports how many places are right, by expected kind; how many proposals pass the checks; how often the model says `unsure`; how many `high` proposals are wrong, out of all `high` ones, and whether that passes the gate; and how often it names the sign ("Shell"). A place without a valid proposal stays "not sure", so it counts as `unsure`. A wrong `high` is the error that matters, because it is shown without asking. `every=2` runs every other place, as for the other cases. The place set runs twice, thinking off and thinking first, and each mode also reports its time per place (median and 95th percentile), the tokens generated per place, reasoning included (median and most), how many reached the ceiling, and the peak app memory.
- **Gate:** a `high` proposal is shown without asking only if the measured wrong-`high` rate is under 5%. Otherwise every proposal becomes a question until a better model or better instructions get it there. The bank-message work uses the same approach.

## 9. What this does not do

- No fixed table of chains or words that decides what a place is, in any form. The words of section 4.1 only read the person's own sentence about a place.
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

The owner approved U1–U6 on 9 November 2026. Until the evaluation of section 8 has passed the 5% gate, no proposal is shown unasked: every proposal becomes a question.

## 11. Phases

- **U-1 (ai-engineer):**
  - the proposal instructions, `parsePlaceProposal` and `proposePlace` in `mobile/src/core/agent/places.ts` (one line of JSON through `respond`; no guided generation, section 3.2);
  - `validatePlaceProposal`, and the place lines of `factsFor` (section 5);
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
