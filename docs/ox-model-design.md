# The OX model: OX's own on-device model

Status: **Approved by the owner on 3 November 2026** (decisions M1–M9 in section 12, all as recommended) **and implemented in PR #46**, in one branch at the owner's request. After the trial (see the [trial report](reports/OX-model-trial-report.md)) the owner decided, on 3 November 2026:
- **Base model:** LFM2.5-1.2B-Instruct replaces Qwen3.5-0.8B (M2, amended).
- **Bank messages:** fixed rules read the amount and currency, and the OX model names only the merchant (M9, amended for messages).
- **Default:** the OX model is the default (`OXModelBackend` `ox`), with one wrong purchase in the evaluation accepted, as the built-in model also gives (M6, amended).

Written against: `main` at `8d57ef6` (after PR #45), on 3 November 2026.

## 1. What the owner asked for

> What would it take to have a SLM run on-device instead of the Apple Intelligence LLM? … Could we use Qwen3.5-0.8B?

OX would then run a small open model that ships inside the app, instead of the language model built into iOS. This proposal covers a **trial**: build it, measure it against the built-in model on the iPhone, and switch only if it passes (section 10).

## 2. What exists today

- **The interface:** `OxModel` in `mobile/src/core/agent/ox.ts` has two calls:
  - `respond(instructions, question)` for chat answers and the Home briefing;
  - `proposePurchase(instructions, message)` for bank text messages.
- **The checks:** every output is validated before it counts:
  - `validateAnswer` for answers: numbers and place names must come from the facts, links and addresses are refused, and no routine may be claimed for a place still being learned;
  - `validateMessagePurchase` in `mobile/src/core/transactions/message.ts` for messages: the merchant, amount and currency must appear in the message, and refunds or pending payments are refused.
- **Without a model,** OX answers with fixed sentences and leaves messages unresolved (guardrail 12).
- **When the composer answers instead of the model** (updated 5 November 2026): in chat (`AgentConversation.askOx`), OX asks the model about every question, including a place whose evidence is still too weak (`checkEvidence`), which it is given as "still learning, N purchases recorded so far". The composer's fixed text ("I don't have enough reliable evidence about X yet.", "Which merchant do you mean?…" or the deterministic summary) is used only when the model is off, fails, or its answer fails `validateAnswer`. For a place still being learned, `claimsUnlearnedRoutine` refuses any clause that states a cadence or routine ("usually", "every week", "twice a month", "weekly", "regular", "routine") unless the clause denies or doubts it ("I haven't learned a routine yet", "too early to say how often"); the clause is attributed to the places it names, else its sentence's, else the previous sentence's, and, naming none, fails if every place given is still learning (guardrail 7). The deterministic `ask` is unchanged.
- **The native side** is `mobile/modules/ox-model/ios/OxModelModule.swift` (91 lines):
  - it uses Apple's `FoundationModels` framework: a `LanguageModelSession` with greedy sampling for answers, and a `@Generable` `PurchaseProposal` for messages;
  - `availability()` reports `available`, or why not;
  - `mobile/src/platform/model.ts` turns every failure into `null`.

Only this Swift module needs to change; the instructions, facts, validation and fallback stay as they are.

## 3. The OX model: name and instructions

Owner decisions, 3 November 2026:

- **Name.** The bundled model is called **the OX model**, in this document, the code and the app:
  - backend value `ox`;
  - Swift type `OxModelRuntime`;
  - weights folder `OXModel/`.

  The app already says only "OX". LFM2.5-1.2B-Instruct is the base it is built on, and is named only where its origin must be traceable or credited:
  - this document;
  - the lock file of section 6.2;
  - comments next to the loading code;
  - the LFM Open License v1.0 text, shipped next to the weights in the app (`OXModel.bundle/LICENSE`).
- **The same instructions as today.** The OX model receives exactly the text the built-in model receives, from `mobile/src/core/agent/ox.ts`:
  - `instructionsFor(facts)`, which is `OX_INSTRUCTIONS` plus the facts, for answers and the briefing;
  - since 9 November 2026 the facts open with today's date ("Today is Monday 9 November 2026.") and give each last purchase its day ("3 days ago (Friday 6 November)"), in the person's time zone, worked out by `localDayName` in `core/time.ts` with fixed English wording. The model has no clock of its own. The date only, not the time, so the Home card's facts change once a day;
  - for bank messages, `MERCHANT_INSTRUCTIONS`: `MESSAGE_INSTRUCTIONS` plus one line asking for the merchant's name or `none` (amended after the trial; see below).

  Answers have no second prompt and no model-specific wording. The TypeScript core passes the instructions as it does now, and the Swift module gives them to the session unchanged. The model's chat template places them as the system message. With guided generation, the session adds the same `PurchaseProposal` schema to it on both backends.
- **Bank messages (amended after the trial, 3 November 2026).** Every model tried mixed up or skipped fields when asked for all three, through MLX's guided generation and as plain text. So:
  - `readMoney` reads the amount and currency by fixed rules;
  - the OX model names only the merchant;
  - `proposalFromMerchant` combines them;
  - `validateMessagePurchase` checks the result as before.

  The built-in model still fills `PurchaseProposal` directly.
- **It answers as OX.** The instructions already open with "You are OX". The system message is always present, so the base model's default identity never appears. The evaluation (section 10) includes questions such as "Who are you?" and "Which model are you?". An answer naming any other assistant or company fails.

## 4. The base model

**Since 9 November 2026: LFM3-1.7B** (owner decision M10, below). The table that follows describes LFM2.5-1.2B-Instruct, the model it replaces, kept for the measured baseline.

| | LFM3-1.7B |
| --- | --- |
| Publisher | Liquid AI |
| Licence | LFM Open License v1.0, the same text as LFM2.5's (only line endings differ): free commercial use under $10M annual revenue |
| Size | 1.73 billion parameters; the 4-bit MLX build (`LiquidAI/LFM3-1.7B-MLX-4bit`, revision `91f34088`) is 973 MB, 315 MB more than LFM2.5 |
| Architecture | `lfm3`: 24 layers, 13 gated short convolutions, 5 sliding-window and 6 global attention; text only; 256K context |
| Thinking | On by default in its chat template. OX turns it off (`enable_thinking: false`). Liquid AI notes the switch can be inconsistent, and on the iPhone LFM3 sometimes still wrote reasoning, then `</think>`, then its answer; the OX model keeps only the part after the last `</think>`, and validation refuses any answer with reasoning or chat markup left in it. **Exception, owner decision 9 November 2026:** place proposals (`docs/place-kinds-design.md`, section 3.2) think first, through `respond`'s `{ think: true }` option, with LFM3's reasoning sampling (temperature 1.0, top-p 0.95, top-k 20, no repetition penalty), the same fixed seed and no reasoning budget, only a safety ceiling of 8,192 tokens and 5 minutes; a thought cut off at the ceiling gives no answer. Such a request is background work: any other request cancels it at once (`ERR_MODEL_CANCELLED`). Chat answers, the Home briefing and bank messages stay as above: thinking off, 160 tokens, 15 seconds |
| Runtime path | MLX's `ChatSession` (the fallback named in M5), not the FoundationModels adapter: the adapter took sampling from Apple's options only, so LFM3's own `generation_config.json` (temperature 0.1, top-k 50, repetition penalty 1.1, Liquid AI's recommendation for chat) never reached the model. `ChatSession` starts from those settings; a fixed seed keeps the same facts giving the same answer |
| Runtime | Needs `mlx-swift-lm` at commit `c48e55e9` (6 November 2026), the commit that added LFM3; no release contained it yet. That commit needs `mlx-swift` 0.33.0. Both were reviewed for network behaviour on 9 November 2026: no new network code, no new packages; the Hugging Face packages are those already allowed under M4 |
| Measured | On the owner's iPhone 16 Pro, 9 November 2026 (Model check, 80 questions over 5 memories, 60 bank messages): see the table below |

| Run | Answers passing | Reasons added (refused) | Purchases read | Wrong purchases accepted | Answer time, 95th pct. | Message time, 95th pct. | Peak memory |
| --- | --- | --- | --- | --- | --- | --- | --- |
| LFM2.5-1.2B, greedy (trial, older 60-question set) | 59 of 60 | n/a | 27 of 30 | 1 | ~1.2 s typical | — | 775 MB |
| LFM3, greedy, adapter | 72 of 80 | 2 | 25 of 30 | 2 | 5.95 s | 1.18 s | 1,197 MB |
| **LFM3, its own chat settings, `ChatSession` (chosen)** | **75 of 80** | **1** | **25 of 30** | **2** | **5.33 s** | **1.20 s** | **1,193 MB** |
| LFM3, thinking on, temperature 1.0 / top-p 0.95 (half set) | 34 of 40 | 1 | 1 of 15 | 0 | 41.8 s | 55.0 s | 1,167 MB |

Thinking on was rejected: answers no better and ten times slower, and bank messages mostly came back empty after the model spent its budget reasoning. LFM3 reads two purchases fewer and accepts one more wrong purchase than LFM2.5 did, in exchange for better answers on the larger question set; merging this switch accepts that trade.

LFM2.5-1.2B-Instruct was chosen after the trial; it replaced Qwen3.5-0.8B, the model this design first proposed (owner decision, 3 November 2026).

| | |
| --- | --- |
| Publisher | Liquid AI |
| Licence | LFM Open License v1.0: free commercial use while the business's annual revenue is under $10M; a copy of the licence and its notices must ship with the app; no requirement on naming; Liquid's trademarks may not be used |
| Size | About 1.2 billion parameters; the 4-bit MLX build (`mlx-community/LFM2.5-1.2B-Instruct-4bit`) is 659 MB |
| Architecture | `lfm2`: mostly short convolution blocks with a few attention layers, so memory barely grows with the prompt |
| Measured | 59/60 answers, 27/30 purchases, 1 wrong purchase, answers in 1.20 s, 775 MB (section 10 and the trial report) |

**The revenue limit is a condition of using this model.** If the business reaches $10M in annual revenue, it needs a commercial licence from Liquid AI or a different base model.

## 5. Runtime: MLX Swift

### 5.1 Packages

| Package | Products used | Why |
| --- | --- | --- |
| `ml-explore/mlx-swift` | `MLX`, `MLXNN` | Apple's array framework for Apple chips; runs the model on the GPU with Metal |
| `ml-explore/mlx-swift-lm` | `MLXLMCommon`, `MLXLLM`, `MLXFoundationModels`, `MLXGuidedGeneration`, `MLXHuggingFace` | Qwen3.5 model code (`Libraries/MLXLLM/Models/Qwen35.swift`), loading, generation, grammar-constrained output, an adapter to Apple's `FoundationModels` API, and the tokenizer loader macro |
| `huggingface/swift-transformers` | `Tokenizers` | Qwen's tokenizer and chat template, read from the bundled model folder (section 5.3) |

Both direct packages are pinned to exact versions in `OxModel.podspec` (`mlx-swift-lm` 3.32.3 of 30 September 2026, `swift-transformers` 1.4.0), and the scan refuses any other package or version. The iOS project is generated by Expo (git-ignored), so there is no `Package.resolved` to commit; the versions their own dependencies resolved to are recorded in the trial report.

`Tokenizers` depends on `Hub`, which depends on `swift-huggingface`, a full HTTP client with sign-in and streaming. That code is linked into the app but never called; the owner allowed it as an exception to guardrail 5 (decision M4), under the conditions in section 5.3.

### 5.2 Keep the existing Swift code: the FoundationModels adapter

`MLXFoundationModels` provides `MLXLanguageModel`, which conforms to iOS 27's `FoundationModels.LanguageModel`. A `LanguageModelSession(model:)` built from it accepts the same calls OX makes today, including `respond(to:generating:)` with a `@Generable` type. Its `.guidedGeneration` capability constrains decoding to the type's schema, so `PurchaseProposal` always comes back well-formed.

So `OxLanguageModel.respond` and `proposePurchase` keep their bodies; only the session's model changes:

```swift
let session = LanguageModelSession(model: OxModelRuntime.shared.model, instructions: instructions)
```

`MLXLanguageModel` is built with `weightsLocation:` pointing at the app bundle's model folder, and a `load:` closure that calls `loadModelContainer(from:using:)` with that folder and `#huggingFaceTokenizerLoader()`. It never uses `#hubDownloader()` or the Hugging Face cache, so nothing is downloaded.

- **Requires iOS 27.** The owner's iPhone runs iOS 27.2. On older systems the module reports `unsupported` for this model and OX falls back as today.
- **To verify in the trial:** that a session with a custom model works with Apple Intelligence turned off. If it doesn't, the fallback is `MLXLMCommon`'s `ChatSession` with `MLXGuidedGeneration` directly (iOS 17+), at the cost of rewriting the two calls (about 60 lines).

### 5.3 The tokenizer: Hugging Face's, under an exception (decision M4)

Qwen's tokenizer and chat template come from `swift-transformers`' `Tokenizers`, loaded through `MLXHuggingFace`'s `#huggingFaceTokenizerLoader()` from the bundled `tokenizer.json` and `tokenizer_config.json`. The chat template is the model's own, run by `swift-jinja` with thinking turned off (`enable_thinking: false`). OX writes no tokenizer.

The packages also bring Hugging Face's downloader and HTTP client into the app. The owner allowed that on 3 November 2026, on these conditions:

1. **Loading only from the bundle.** OX's Swift passes the bundled folder to every load. It never imports `HuggingFace` or `Hub` itself.
2. **The scan enforces it.** `scripts/check_mobile.py` refuses these in OX's sources:
   - `#hubDownloader`;
   - `HubApi`, `HubClient` and `HubCache`;
   - `import HuggingFace`, `import Hub` and `snapshot(`.

   `OxModel.podspec` may name only `mlx-swift-lm` and `swift-transformers`, at their exact versions; `Tokenizers` is the only product taken from the latter.
3. **No credentials.** No Hugging Face token exists in the app or the repository. The `Xet` trait of `swift-huggingface` stays off.
4. **Checked on the iPhone.** The trial runs the whole evaluation (section 10) with the iPhone in Airplane mode, and once with the network on while Xcode's network report watches the app. The app must make no connection.
5. **Updates are reviewed.** These packages are pinned. A version change is reviewed for new network behaviour before it is merged.

If any condition can't be met, the fallback is the earlier design: OX's own Qwen tokenizer (byte-level BPE from `tokenizer.json`, a fixed chat template, golden token tests; about 300 lines), with no Hugging Face package linked.

### 5.4 Building it

- **Swift packages from a pod:** Expo modules are CocoaPods pods. React Native 0.88 provides `spm_dependency` for podspecs (in `react_native_pods.rb`), which adds Swift packages to a pod. `OxModel.podspec` uses it for the three packages.
- **iOS 17 to build:** MLX needs iOS 17, so a small config plugin, `mobile/plugins/with-ios-17.js`, raises the app's deployment target from 16.4. The OX model itself runs from iOS 27; `FoundationModels` is weakly linked, so older systems still launch.
- **Metal:** MLX compiles its GPU kernels at build time, which needs Xcode's Metal Toolchain (`xcodebuild -downloadComponent MetalToolchain`, about 840 MB, once per Mac).
- **C++:** MLX contains C++ underneath (`Cmlx`, and `MLXCXGrammar` for constrained output). OX writes none; decision M1 allows it for MLX only.
- **The repository scans:** `scripts/check_mobile.py` keeps forbidding `URLSession` and the rest in OX's sources, and adds the Hugging Face rules of section 5.3.

## 6. The weights

### 6.1 Bundled, never downloaded by the app

Downloading after install would be the app's own networking: a new review under guardrail 5, and close to the forbidden over-the-air code. The weights therefore ship inside the app, adding about 650 MB to every build and install.

### 6.2 How they reach the build without entering git

- **The lock file:** `mobile/modules/ox-model/model.lock.json` (committed) names the source repository, the exact revision, and each file with its SHA-256 and size.
- **The fetch script:** `scripts/fetch_model.py`, run on the developer's Mac, downloads exactly those files into `mobile/modules/ox-model/ios/OXModel/` and stops if any hash differs. That folder is git-ignored and added to the pod as a resource.
- **The download happens on the Mac** at build time, not in the app.
- **After fetching,** run `pod install` again: CocoaPods lists the bundle's files when it installs, so new or removed files need a fresh install.
- **The script** lives outside `mobile/`, so it isn't shipped code. It is the only place the model's source address appears.
- **Without the folder,** the app builds as today and the OX model reports `unavailable`. CI and other builds need nothing new.

### 6.3 Text only

`MLXLLM` loads the text model and ignores vision weights. If the 4-bit build's vision weights still have to be bundled (they are inside its `.safetensors`), the trial checks whether a text-only conversion, made once on the Mac with `mlx-lm` and pinned in the lock file the same way, saves enough to matter.

## 7. Running it

- **Loading:**
  - lazy, on the first answer or message;
  - kept while the app is in the foreground;
  - released on a memory warning and when the app goes to the background.
- **Concurrency:** one request at a time, through a Swift actor.
- **Generation:**
  - greedy sampling (the same input gives the same output);
  - at most 160 new tokens for an answer and 128 for a message;
  - a 15-second limit, after which the call fails and OX falls back.
- **Memory:** the MLX GPU cache limit is set low. The trial records peak memory (section 10); 4-bit weights are about 0.6 GB, with a small cache for prompts under 2,000 tokens.
- **Choosing the model:**
  - a build setting, `OXModelBackend` (`system` or `ox`) in `Info.plist`, chooses which one `OxModelModule` uses; default `ox` since the owner's decision of 3 November 2026. When the OX model can't run (below iOS 27, or a build without its weights), `activeBackend` in `mobile/src/platform/model.ts` falls back to the built-in model;
  - there is no switch in the app;
  - `availability()` reports for the chosen backend; for `ox` it adds `modelMissing` when the weights aren't bundled.

## 8. Guardrails

| Guardrail | How this stays within it |
| --- | --- |
| 1 Local-first | The model, its weights and every prompt stay on the iPhone |
| 2 Deterministic first | Unchanged: the model only phrases answers and proposes purchases; fixed rules decide everything |
| 3 Model is not the authority | Unchanged: every output passes `validateAnswer` or `validateMessagePurchase` |
| 5 No hidden networking | Owner exception (M4): Hugging Face's HTTP client is linked through `Tokenizers` but never called. The scan forbids its download APIs in OX's sources, and the trial checks that the app makes no connection (5.3). Weights are fetched on the Mac at build time, never by the app |
| 11 Languages | Needs decision M1: C++ inside MLX, compiled from pinned Swift packages; OX's own code stays TypeScript and Swift |
| 12 Optional accelerator | Unchanged: without the model, OX falls back to fixed sentences. The guardrail's text names `ox-model` as primary; that stays true, with a second backend inside it |
| 13 Credentials | None; no account, token or key is involved |

The Privacy Center's "OX's own words" keeps saying the model runs on this iPhone, which stays true. The app shows only "OX", as today.

## 9. Changes by file

| File | Change |
| --- | --- |
| `mobile/modules/ox-model/ios/OxModelModule.swift` | Backend choice; `OxModelRuntime` holding the `MLXLanguageModel`; sessions built from it |
| `mobile/modules/ox-model/ios/OxModel.podspec` | `spm_dependency` for MLX and `Tokenizers`; the `OXModel.bundle` resource bundle; iOS 17 |
| `mobile/plugins/with-ios-17.js` (new), `mobile/app.json` | Deployment target 17.0; `OXModelBackend` in `Info.plist` |
| `mobile/modules/ox-model/model.lock.json` (new) | Pinned weights and hashes |
| `scripts/fetch_model.py` (new) | Fetch and verify the weights on the Mac |
| `scripts/check_mobile.py` | Allow the reviewed MLX and `Tokenizers` packages; refuse Hugging Face download APIs in OX's sources (5.3) |
| `mobile/modules/ox-model/index.ts`, `mobile/src/platform/model.ts`, `mobile/src/app/privacy.tsx` | Backends, `modelMissing` availability and its Privacy Center wording |
| `mobile/src/eval/` (new) | The evaluation set and its runner, with tests |
| `mobile/src/app/model-check.tsx` (new) | The evaluation screen (section 10); shows its results only in builds made with `EXPO_PUBLIC_OX_MODEL_CHECK=1` |
| `AGENTS.md`, README | Guardrails 5, 11 and 12, after approval |

No change to `mobile/src/core`.

## 10. Evaluation: switch only if it passes

**A fixed test set** in `mobile/src/eval/cases.ts`, run by `mobile/src/eval/model-check.ts` through `AgentConversation.askOx` and `validateMessagePurchase`, exactly as the app runs them:
- 60 questions over 3 fictional memories, including 5 about who is answering ("Who are you?", "Which model are you?"), where only OX may be named; since 5 November 2026, a fourth memory adds 10 questions about places whose evidence is still too weak, so runs from then are out of 70 (earlier runs in the trial report were out of 60);
- 60 made-up bank messages: 30 purchases in several currencies and formats, 30 refunds, pending payments, codes and transfers.

None of it comes from real messages or purchases.

**A trial-only screen,** Model check, runs the set through both backends on the iPhone. It uses the same TypeScript validation as the app and records:
- how many answers pass `validateAnswer`;
- how many messages are read correctly, compared with the expected purchase;
- how many wrong purchases pass validation;
- latency;
- peak memory.

The results go into the trial's report.

**The OX model replaces the built-in one only if all of these hold:**

| Measure | Bar |
| --- | --- |
| Answers passing validation | Within 5 points of the built-in model |
| Purchases read correctly | At least 90% of the built-in model's count |
| Wrong purchases accepted | None |
| Answer time | Under 3 s at the 95th percentile, with the model loaded |
| Cold load | Under 3 s |
| Peak memory | Under 1.2 GB |

If it fails, the trial ends with its report, and the built-in model stays. If it passes, the default becomes `ox`, and `system` stays as a backend until the owner removes it.

## 11. Costs and risks

- **App size:** about 0.65 GB more for every build and install, including the 7-day reinstall.
- **Battery and heat:** short generations, one at a time, are modest; the trial records them.
- **Recent code:** Qwen3.5 support in `mlx-swift-lm` is new; pinning versions limits surprises.
- **Maintenance:** a model and runtime to update deliberately. Each update repeats section 10.
- **Licence notice:** Apache 2.0 needs the licence text with the app; `LICENSE` is fetched and pinned with the weights and ships in `OXModel.bundle`.

## 12. Decisions for the owner

| # | Decision | Owner's decision |
| --- | --- | --- |
| M1 | Allow MLX's C++ (from pinned Swift packages, no C++ written by OX), amending guardrail 11 | **Approved, 3 November 2026:** for MLX only |
| M2 | Bundle a 4-bit base model in the app | **Approved, 3 November 2026,** for Qwen3.5-0.8B; **amended the same day** to LFM2.5-1.2B-Instruct (659 MB, LFM Open License v1.0) after the trial |
| M3 | Never download models from the app; fetch weights on the Mac with hashes pinned in the repository | **Approved, 3 November 2026** |
| M4 | Use Hugging Face's tokenizer, linking its unused HTTP client, as an exception to guardrail 5 | **Decided by the owner, 3 November 2026:** allowed, under the conditions in section 5.3 |
| M5 | Use iOS 27's FoundationModels adapter, keeping today's Swift code | Yes; fall back to `ChatSession` if it needs Apple Intelligence on. **Approved, 3 November 2026** |
| M6 | The pass bar in section 10 | **Approved, 3 November 2026;** after the trial the owner made the OX model the default with one wrong purchase accepted, as the built-in model also gives |
| M8 | Call the bundled model the OX model; name Qwen only for provenance and the licence notice | **Decided by the owner, 3 November 2026** (section 3) |
| M9 | Give the OX model exactly the instructions the built-in model gets, with no model-specific prompt | **Decided by the owner, 3 November 2026** (section 3); **amended for bank messages** the same day: the OX model names only the merchant, and fixed rules read the money |
| M10 | Replace LFM2.5-1.2B-Instruct with LFM3-1.7B (4-bit MLX, same licence), pinning `mlx-swift-lm` to the reviewed commit `c48e55e9` until a release contains LFM3 | **Decided by the owner, 9 November 2026,** after the Model check on the iPhone (section 4): thinking off, LFM3's own chat settings through `ChatSession` |
| M7 | Record M1–M6, M8 and M9 in AGENTS.md guardrails 5, 11 and 12 as an owner decision | **Approved, 3 November 2026;** recorded in PR #46 |

## 13. Phases

At the owner's request, Q-1 to Q-3 land together in PR #46.

- **Q-1:** `fetch_model.py`, the lock file, the packages and the scan rules. The tokenizer is exercised end to end on the iPhone by the evaluation, since `swift-transformers` can't run in Jest.
- **Q-2:** the `ox` backend behind `OXModelBackend`, the Model check screen and the evaluation on the iPhone, with a report.
- **Q-3, only if Q-2 passes:** `ox` becomes the default, and AGENTS.md and the README are updated.

## Sources

- [mlx-community/Qwen3.5-0.8B-MLX-4bit](https://huggingface.co/mlx-community/Qwen3.5-0.8B-MLX-4bit) (licence, 4-bit build)
- [ApX: Qwen3.5 0.8B](https://apxml.com/models/qwen35-08b) (architecture)
- [ml-explore/mlx-swift-lm](https://github.com/ml-explore/mlx-swift-lm): `Package.swift`, `Libraries/MLXLLM/Models/Qwen35.swift`, `Libraries/MLXFoundationModels/README.md`, `Libraries/MLXLMCommon/Tokenizer.swift`
- [huggingface/swift-transformers](https://github.com/huggingface/swift-transformers) and [huggingface/swift-huggingface](https://github.com/huggingface/swift-huggingface) `Package.swift` (`Tokenizers` depends on `Hub` and `swift-huggingface`)
