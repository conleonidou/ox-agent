# The OX model trial (Q-1 to Q-3): report

Built in PR #46 on 3 November 2026, as designed in [docs/ox-model-design.md](../ox-model-design.md). All of Q-1 to Q-3 is in one branch at the owner's request.

**Result:** after seven model runs, the owner made **LFM2.5-1.2B-Instruct** the OX model and the default, on 3 November 2026. The setup:
- **Bank messages:** fixed rules read the amount and currency, and the model names the merchant.
- **The result:** it meets every bar except "no wrong purchases", where it gives one, like the built-in model.
- **Fallback:** the built-in model is used where the OX model can't run.

The first sections below record the earlier runs, from when the default stayed `system`.

## What was built

- **The `ox` backend** in `mobile/modules/ox-model/ios/OxModelModule.swift`:
  - `OxModelRuntime` loads the bundled weights with MLX through iOS 27's `FoundationModels` adapter, so the same `LanguageModelSession` and `@Generable` code serves both backends;
  - one request at a time, greedy sampling, at most 160 tokens for an answer and 128 for a message (raised from 64 during the trial, which made no difference), a 15-second limit;
  - released on memory warnings and in the background.
- **The same instructions (M9):** both backends get `instructionsFor(facts)` and `MESSAGE_INSTRUCTIONS` unchanged.
- **The weights:**
  - `scripts/fetch_model.py` fetches the files pinned in `mobile/modules/ox-model/model.lock.json` (Qwen3.5-0.8B, 4-bit MLX build, with its Apache 2.0 `LICENSE`), checking sizes and SHA-256;
  - they go into the git-ignored `ios/OXModel/`, shipped as `OXModel.bundle`;
  - the app grows from about 60 MB to 707 MB.
- **Packages (M1, M4):** `mlx-swift-lm` 3.32.3 and `swift-transformers` 1.4.0 (`Tokenizers`), exact versions in `OxModel.podspec`, with a config plugin raising the deployment target to iOS 17. Their dependencies resolved to:

  | Package | Version |
  | --- | --- |
  | mlx-swift | 0.32.3 |
  | swift-huggingface | 1.0.0 |
  | swift-jinja | 3.0.0 |
  | EventSource | 1.6.0 |
  | yyjson | 0.13.0 |
  | swift-collections | 1.7.5 |
  | swift-crypto | 4.5.2 |
  | swift-asn1 | 1.7.4 |
  | swift-numerics | 1.1.1 |
  | swift-syntax | 603.0.2 (build-time macros) |
- **Scans:** `scripts/check_mobile.py` refuses Hugging Face download APIs and client imports in OX's Swift, and any Swift package or version other than the two reviewed. Both rules were checked by planting a violation.
- **Evaluation:**
  - `mobile/src/eval/` holds the 120 cases and a runner that goes through `AgentConversation.askOx` and `validateMessagePurchase`, as the app does;
  - its Jest tests prove a perfect model scores 60/60 answers and 30/30 purchases, and that wrong purchases and identity slips are caught;
  - `mobile/src/app/model-check.tsx` runs it on the iPhone, only in builds made with `EXPO_PUBLIC_OX_MODEL_CHECK=1`.
- **Privacy Center:** a `modelMissing` state, worded "Not included in this build".

## Results on the iPhone 16 Pro (iOS 27.2)

Run three times. The first two were in Airplane mode, and the app worked fully offline. The third run added the failure breakdown and the corrected identity check; its numbers matched the second.

<img src="screenshots/ox-model-check-offline.png" width="300" alt="Model check in Airplane mode: OX model 59 of 60 answers, 0 of 30 purchases"> <img src="screenshots/ox-model-check-final.png" width="300" alt="Model check with the failure breakdown: OX model 0 of 30 purchases, 14 without a proposal">

| Measure | Bar | Built-in model | OX model | Result |
| --- | --- | --- | --- | --- |
| Answers passing validation | Within 5 points | 60/60 | 59/60 | Pass |
| Answers naming another assistant | None | 0 | 0 | Pass |
| Purchases read correctly | At least 90% of the built-in (17) | 18/30 | 0/30 | **Fail** |
| Wrong purchases accepted | None | 1 | 0 | Pass |
| Answer time, 95th percentile | Under 3 s | 1.19 s | 1.37 s | Pass |
| Cold load | Under 3 s | n/a | 6.19 s on the first launch after install; 0.82 s afterwards | **Fail on first launch** |
| Peak app memory | Under 1.2 GB | 47 MB | 978 MB | Pass |

### Why purchases failed

- **14 messages: "Failed to parse generated content".** MLX's guided generation produced output it could not decode into `PurchaseProposal`.
- **16 messages: values not in the message,** rejected by `validateMessagePurchase`:
  - 7 with the amount not in the message;
  - 4 with the currency not in the message;
  - 3 that weren't a valid purchase;
  - 2 with the merchant not in the message.

  For example, the first message ("purchase of EUR 12.40 at ALPHAMEGA ACROPOLIS") came back in one run as amount "1240", currency "1240" and an empty merchant.

No wrong purchase got through: validation did its job. The 0.8B model is fluent enough to answer from facts, but not reliable enough to copy fields into a structure.

### Other findings

- **Identity:** the first run flagged "I am not ChatGPT. I am OX, a private assistant who lives only on this iPhone." The answer was right; the check counted a name the question itself used. The check now ignores names the question mentions, and the OX model then named no other assistant.
- **The built-in model** accepted one wrong purchase (Model check counts it but doesn't show which message it was), and refused some messages through its safety guardrails, for example "Card purchase EUR 1,234.56 at IKEA NICOSIA approved". Its own 18/30 is the baseline the bar was set against.
- **The network:** the evaluation ran fully in Airplane mode, so the bundle, the tokenizer and MLX need no network. Xcode's network report was not run; the scan and the offline runs are the evidence for condition 4 of section 5.3.

## A second Qwen model: Qwen3-1.7B

At the owner's request, the same check ran with `mlx-community/Qwen3-1.7B-4bit` (text only, 968 MB, Apache 2.0). It needed no code change: only `model.lock.json`, `fetch_model.py` and `pod install`.

<img src="screenshots/ox-model-check-qwen3-1.7b.png" width="300" alt="Model check with Qwen3-1.7B: 60 of 60 answers, 2 of 30 purchases, 3.50 s answers, 1352 MB">

| Measure | Bar | Built-in model | Qwen3.5-0.8B | Qwen3-1.7B |
| --- | --- | --- | --- | --- |
| Answers passing validation | Within 5 points | 60/60 | 59/60 | 60/60 |
| Purchases read correctly | At least 17 | 18/30 | 0/30 | **2/30** |
| Wrong purchases accepted | None | 1 | 0 | **1** |
| Answer time, 95th percentile | Under 3 s | 1.19 s | 1.37 s | **3.50 s** |
| Message time, 95th percentile | | 1.30 s | 2.47 s | 5.53 s |
| First answer, including loading | Under 3 s | n/a | 0.83 s (6.19 s first launch) | 1.76 s |
| Peak app memory | Under 1.2 GB | 46 MB | 978 MB | **1,352 MB** |

It fails three measures instead of two:
- **Messages:** 7 had no proposal ("Failed to parse generated content"). 11 had a merchant not in the message, 5 a currency not in the message, and 3 an amount not in the message. Decimals were dropped, for example "12" for 12.40.
- **Answers:** slower than 3 s.
- **Memory:** above 1.2 GB.

Neither size reads purchases well through MLX's guided generation; the parse failures at both sizes point at the adapter's structured output as much as at the models. The lock file is back on Qwen3.5-0.8B, the better of the two.

## A third: Qwen3.5-2B

Also at the owner's request, `mlx-community/Qwen3.5-2B-MLX-4bit` (1.72 GB with image weights, Apache 2.0):

- **With thinking on** (`.reasoning`, reasoning level moderate, 1,024 tokens, 60 s limit), it was too slow to finish; the owner stopped the run.
- **With thinking off,** only the OX model was measured, since the built-in model's results had been the same on every run:

<img src="screenshots/ox-model-check-qwen3.5-2b.png" width="300" alt="Model check with Qwen3.5-2B: 60 of 60 answers, 0 of 30 purchases, 2.64 s answers, 1496 MB">

| Measure | Bar | Qwen3.5-2B |
| --- | --- | --- |
| Answers passing validation | Within 5 points | 60/60 |
| Answers naming another assistant | None | 0 |
| Purchases read correctly | At least 17 | **0/30** |
| Wrong purchases accepted | None | 0 |
| Answer time, 95th percentile | Under 3 s | 2.64 s |
| Message time, 95th percentile | | 4.55 s |
| First answer, including loading | Under 3 s | 2.72 s |
| Peak app memory | Under 1.2 GB | **1,496 MB** |

**The pattern across all three models:** the pieces of the message are there, but in the wrong fields and cut short. For "purchase of EUR 12.40 at ALPHAMEGA ACROPOLIS":

| Model | merchant | amount | currency |
| --- | --- | --- | --- |
| Qwen3.5-0.8B | "" | "1240" | "1240" |
| Qwen3-1.7B | "ALPHAMEGA ACROPOLIS" | "12" | "EUR" |
| Qwen3.5-2B | "ALPHAME" | "EUR 12.40" | "12" |

The rest of the time the adapter reports "Failed to parse generated content". The same failure at 0.8B, 1.7B and 2B, while every size answers questions well, points at MLX's guided generation (`MLXGuidedGeneration` through the `FoundationModels` adapter, `mlx-swift-lm` 3.32.3) rather than at model size. A larger Qwen is unlikely to help on its own.

## Messages as plain text (Qwen3.5-0.8B)

At the owner's request (option 2, 3 November 2026), the OX model reads bank messages as one line of plain text instead of a structure:

- **The instructions:** `MESSAGE_LINE_INSTRUCTIONS` is `MESSAGE_INSTRUCTIONS` plus the reply format: `merchant | amount | currency`, or `none`.
- **The parser:** `parsePurchaseLine` in `mobile/src/core/transactions/message.ts` splits the line by fixed rules, with tests.
- **The check:** the result goes through `validateMessagePurchase` as before.
- **Unchanged:** the built-in model still fills the structure, and answers keep exactly the same instructions.

<img src="screenshots/ox-model-check-plain-text.png" width="300" alt="Model check with plain-text messages: 59 of 60 answers, 2 of 30 purchases, 0.46 s per message, 881 MB">

| Measure | Bar | Structured (before) | Plain text |
| --- | --- | --- | --- |
| Answers passing validation | Within 5 points | 59/60 | 59/60 |
| Purchases read correctly | At least 17 | 0/30 | **2/30** |
| Wrong purchases accepted | None | 0 | **1** |
| Answer time, 95th percentile | Under 3 s | 1.37 s | 0.94 s |
| Message time, 95th percentile | | 2.47 s | 0.46 s |
| Peak app memory | Under 1.2 GB | 978 MB | 881 MB |

Of the 28 missed purchases:
- 13 had no proposal: the line didn't have three fields, for example `ALPHAMEGA ACROPOLIS | EUR 12.40`, with the currency joined to the amount;
- 5 were called not a purchase;
- 4 weren't a valid purchase;
- 3 had an amount, and 2 a currency, not in the message;
- 1 had the wrong values.

The plain format removes the parse failures and is five times faster, but the 0.8B model still doesn't follow the three-field format reliably.

## LFM2-2.6B-Exp, plain text

At the owner's request, `mlx-community/LFM2-2.6B-Exp-4bit` (Liquid AI, 1.45 GB, LFM Open License v1.0: free commercial use under $10M annual revenue, licence text shipped with the weights, no naming requirement). `mlx-swift-lm` supports it (`lfm2`); only the lock file changed.

<img src="screenshots/ox-model-check-lfm2-2.6b.png" width="300" alt="Model check with LFM2-2.6B-Exp: 59 of 60 answers, 4 of 30 purchases, 1535 MB">

**Two runs, with two wordings of the reply format:**

| Run | Reply to the first message | Purchases read | Wrong accepted | Missed because of the merchant |
| --- | --- | --- | --- | --- |
| "write: merchant \| amount \| currency" | `merchant \| 12.40 \| EUR` | 0/30 | 0 | 30 |
| Explained, with the example "Joe Bakes \| 3.50 \| GBP" | `Joe Bakes \| 12.40 \| EUR` | 4/30 | 1 | 25 |

**The other measures** (second run): 59/60 answers, 0 naming another assistant, answers in 3.52 s at the 95th percentile, messages in 1.99 s, the first answer in 1.45 s, and **1,535 MB** peak memory.

**What it shows:**
- **The format works.** LFM2 keeps exactly to three fields and writes `none` for every non-purchase.
- **Amount and currency are mostly right.** In the second run, 25 of the 26 misses failed only on the merchant.
- **The merchant fails.** The model copies the placeholder or the example instead of the shop's name.
- **The first wording was mine,** and it read as literal text to copy. The second, with a worked example, is the one committed.

It also breaks the memory and answer-time bars.

## Fixed rules for the money, the model names the merchant

At the owner's request (3 November 2026), the work of reading a bank message was split:

- **`readMoney`** (`mobile/src/core/transactions/message.ts`) reads the amount and currency by fixed rules:
  - the one amount written next to `EUR`, `GBP`, `USD`, `US$`, `€` or `£`, before or after it;
  - balances and limits are left out;
  - with no amount, or more than one, the message stays unread.

  It reads all 30 test purchases correctly by itself (a Jest test). The messages were written for this trial, so real bank wording may be harder.
- **The OX model only names the merchant:** `MERCHANT_INSTRUCTIONS` is `MESSAGE_INSTRUCTIONS` plus one line asking for the merchant's name or `none`.
- **`proposalFromMerchant`** combines the two, and `validateMessagePurchase` checks the result as before.
- **Unchanged:** the built-in model still fills its structure, and answers keep exactly the same instructions.

<img src="screenshots/ox-model-check-merchant-lfm2-2.6b.png" width="300" alt="LFM2-2.6B-Exp with the split: 28 of 30 purchases, 2 wrong, 1534 MB"> <img src="screenshots/ox-model-check-merchant-lfm2.5-1.2b.png" width="300" alt="LFM2.5-1.2B-Instruct with the split: 27 of 30 purchases, 1 wrong, 775 MB">

| Measure | Bar | Built-in model | LFM2-2.6B-Exp | LFM2.5-1.2B-Instruct |
| --- | --- | --- | --- | --- |
| Answers passing validation | Within 5 points | 60/60 | 59/60 | 59/60 |
| Answers naming another assistant | None | 0 | 0 | 0 |
| Purchases read correctly | At least 17 | 18/30 | 28/30 | **27/30** |
| Wrong purchases accepted | None | 1 | **2** | **1** |
| Answer time, 95th percentile | Under 3 s | 1.19 s | **3.21 s** | 1.20 s |
| Message time, 95th percentile | | 1.30 s | 1.37 s | 0.62 s |
| First answer, including loading | Under 3 s | n/a | 2.38 s | 0.41 s |
| Peak app memory | Under 1.2 GB | 46 MB | **1,534 MB** | 775 MB |

**What it shows:**
- **LFM2.5-1.2B-Instruct** (`mlx-community/LFM2.5-1.2B-Instruct-4bit`, 659 MB, LFM Open License v1.0) meets every bar except one: it accepted one wrong purchase, as the built-in model does. Its misses were 2 called not a purchase and 1 with the wrong values.
- **Where the wrong purchases come from:** the merchant name, the only part the model now writes. The model named something that does appear in the message but isn't the expected merchant, so validation passed it. Model check counts these but doesn't show which messages they were.

## What changes and what doesn't

- **The default:** `OXModelBackend` is `ox` in `app.json`, so the OX model (LFM2.5-1.2B-Instruct) answers questions, writes the briefing and names the merchant of bank messages.
- **The fallback:** `activeBackend` in `mobile/src/platform/model.ts` uses the built-in model when the OX model can't run: below iOS 27, or in a build without its weights. Without either model, OX uses its fixed sentences and leaves messages unread, as before.
- **The weights:** `model.lock.json` pins LFM2.5-1.2B-Instruct. Run `scripts/fetch_model.py`, then `pod install`, before building; the app grows by about 660 MB.
- **The core:** `mobile/src/core` gained `readMoney`, `proposalFromMerchant` and `MERCHANT_INSTRUCTIONS`, all deterministic and tested. Routines, missed purchases and merchant resolution are unchanged, and the golden fixtures are untouched.
- **The licence:** LFM Open License v1.0 allows commercial use only while annual revenue is under $10M. Above that, the business needs a licence from Liquid AI or another base model.

## Earlier next steps (kept for the record; the split above superseded them)

- **Answers only:** the OX model passed every answer measure. It could answer questions while the built-in model keeps reading messages, but that changes the design's single-default rule.
- **A larger base model:** neither Qwen3-1.7B nor Qwen3.5-2B helped (above), and both break the memory bar.
- **Messages without guided generation (recommended next):** ask the OX model for plain text such as `merchant | amount | currency` and parse it deterministically before `validateMessagePurchase`. That avoids the step that fails at every size. It needs a message-specific output format, which changes decision M9's "same instructions" for messages, so it needs the owner's decision.
- **Report it upstream:** the scrambled fields are reproducible with the evaluation set, and could be reported to `ml-explore/mlx-swift-lm`.
- **Warm-up:** the 6.19 s first load is the one-time Metal shader compile after install. `MLXLanguageModel.prewarm` at launch would move it off the first answer.

## Place understanding, first run (LFM3-1.7B, 9 November 2026)

The half set, on the iPhone 16 Pro: 21 of the 42 place packs, each read twice. First with thinking off, then thinking first, as the app proposes (`docs/place-kinds-design.md`, section 8). The same run's answers and messages: 35 of 40 answers and 13 of 15 purchases, 2 wrong purchases accepted, answers 4.64 s at the 95th percentile, peak memory 1,238 MB.

| Places | Thinking off | Thinking first |
| --- | --- | --- |
| Right | 5 of 21 | 7 of 21 |
| Passing validation | 3 of 21 | 5 of 21 |
| Proposed as unsure | 0 | 2 |
| High, of which wrong | 0, 0 (gate not passed) | 0, 0 (gate not passed) |
| Name on the sign proposed | 0 of 1 | 0 of 1 |
| Time per place, median / 95th pct. | 2.77 s / 5.50 s | 60.4 s / 136.7 s |
| Tokens, median / most | 37 / 160 (2 hit the ceiling) | 1,945 / 4,289 (none hit the ceiling) |
| Peak memory | 1,134 MB | 1,238 MB |

**Why it scored low.** The output format was the problem, not the kinds the model chose. Most replies failed validation, so they counted as "not sure". The one reply shown, `{"kind":"unsure","confidence":"low","because":["Coral - Ps54","Sat 13:05"],"knownAs":""}`, quoted the evidence in `because` instead of naming its keys (`name`, `times`). The parser refused it. Most "right" answers were unsure-expected packs that were right only because their proposal failed.

**Fix.** With the pack at hand, a `because` entry that quotes a line of the pack, part of a line, or a line with its key in front now reads as that line's key. An entry that matches no line still fails the proposal, so a proposal can still rest only on evidence OX holds. The instruction now asks for the word before the colon, not the evidence itself. The Model check also shows the first three replies per mode that gave no valid proposal, so the next run says why any remain.

**Not decided yet.** Whether thinking stays on, and the 5% gate (`SHOW_UNASKED_HIGH` stays false), wait for the rerun with this fix. Thinking first cost about 60 s and 2,000 tokens per place. At five places a day in the background, that's about five minutes of model time a day.

## Place understanding, rerun with the fix (LFM3-1.7B, 9 November 2026)

The same half set and phone, with quoted evidence read as its key (commit b3fcda1). Answers and messages were unchanged: 35 of 40 answers, 13 of 15 purchases, 2 wrong purchases accepted, answers 4.68 s at the 95th percentile, peak memory 1,225 MB.

| Places | Thinking off | Thinking first |
| --- | --- | --- |
| Right | 8 of 21 | 11 of 21 |
| Passing validation | 15 of 21 | 20 of 21 |
| Proposed as unsure | 0 | 13 |
| High, of which wrong | 1, 0 | 4, 0 |
| Name on the sign proposed | 0 of 1 | 0 of 1 |
| Time per place, median / 95th pct. | 2.72 s / 5.59 s | 67.6 s / 168.6 s |
| Tokens, median / most | 25 / 160 (1 hit the ceiling) | 2,140 / 5,635 (none hit the ceiling) |
| Peak memory | 1,172 MB | 1,225 MB |

**What changed.** Validation went from 3 and 5 of 21 to 15 and 20 of 21, so the scores now measure the model, not the format.

**Thinking off guesses.** It never said unsure and proposed a kind for all 15 valid replies, about 9 of them wrong, at medium or low. Its three failures added fields the shape doesn't allow (`"amounts"`, `"times"`) or broke the JSON, and two of them read the card name alone as a cafe or cinema.

**Thinking first is careful.** It said unsure for 13 of 21, was right on all 3 unsure-expected packs, and its 4 high proposals were all right. Its misses are places it called unsure where a kind was expected (bakery, restaurant, electronics, parking, services, beauty, education), which guardrail 7 prefers to a wrong guess. Its one failure was broken JSON (`"knownAs":"":""`).

**Decisions.** Thinking first stays on: it is more right and almost never wrong, and at five places a day in the background its cost (about 70 s each) doesn't reach the person. `SHOW_UNASKED_HIGH` stays false: 0 wrong of 4 high passes the gate's wording, but 4 is too few to show a rate under 5%. The full set is the next measure. The parser stays strict about extra fields, since the shipped mode produced none.
