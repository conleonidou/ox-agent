# OX Agent for iPhone: React Native architecture plan

> **Status, 1 November 2026:** the Kotlin Android MVP is archived at the git tag `android-mvp-final` and removed from `main`, after every component in section 5 reached golden parity (campaign evaluation last). Its fixtures stay in `mobile/test/golden/` as frozen data; where this plan says the Android project or its CI keeps running, read it as "at that tag".

Status: **direction approved by the owner on 31 October 2026**:

> Do the full React Native for iOS development, keep the Android MVP as Lessons Learned.

This document turns that decision into a buildable plan. Slices start only after the owner approves this plan in PR #9. It refines RFC v0.4 for iOS and must not weaken any privacy guardrail. Guardrail 11 is amended in `AGENTS.md` in the same PR.

## 1. Decision

- **iPhone app:** React Native with **Expo**, written in **TypeScript (strict)**, in a new top-level `mobile/` directory of this repository.
- **Shared code:** UI and the deterministic core are both TypeScript. The Kotlin core is **ported, not shared**.
- **Android MVP:** the Kotlin app (PR-001 to PR-016) is **frozen as the reference implementation** and summarised in [Android MVP lessons learned](android-mvp-lessons-learned.md).
  - It receives only security or build fixes.
  - Its tests become **golden fixtures** that the TypeScript port must reproduce exactly.
- **Native code:** Swift, only through **Expo Modules**, and only for platform capabilities JavaScript cannot reach: App Intents, Foundation Models, crypto.
- **Still forbidden:** Rust, C++, JNI and UniFFI.
- **Android React Native build:** not a goal now. The design keeps it possible later.

## 2. Guardrails, restated for React Native

| Guardrail | How the React Native app satisfies it |
| --- | --- |
| 1 Local-first | No backend, accounts, cloud sync, crash reporting or analytics SDK. The Life Graph lives in on-device SQLite. |
| 2 Deterministic first | Parsing, resolution, habits, negative events, campaigns, the gate and the composer are pure TypeScript in `mobile/src/core`, with no React and no I/O. |
| 3–4 Gate is the authority | A TypeScript port of the typed Privacy Gate, with the same enums, deny-by-default order and **exhaustive matrix tests**, checked against Kotlin-generated decisions. |
| 5 No hidden networking | iOS has no install-time internet permission, so this is enforced in code and CI (section 7). **Expo over-the-air updates are disabled**, because they are server-supplied code. No `fetch`, `XMLHttpRequest` or `WebSocket` outside a reviewed module, and none exists today. |
| 6–8 Provenance, uncertainty, deletion | The same schema shape: observations, derived records, provenance edges, cascading deletion and tombstones. Ported repository and migration tests. |
| 9 Campaign DSL | A port of the typed DSL with the strict decoder, malicious-rule tests and fuzz loop. |
| 10 Consent | The same purpose-, destination- and payload-bound consent model. |
| 12 Optional model | `ModelRouter` and `TextModel` in TypeScript. Apple Foundation Models through a Swift Expo module, **on-device only**, still gated, validated, with deterministic fallback. |
| 13 Credentials outside models | Keys live in the Keychain and Secure Enclave, behind native code, and never reach JavaScript as raw keys or the model. |

## 3. iOS platform realities (unchanged from the earlier draft)

- **No notification reading.** iOS cannot read other apps' notifications.
  - **Primary input:** a Shortcuts **"Wallet transaction"** automation (iOS 17+) calling an OX Agent **App Intent** with merchant, amount and card. It is local, Apple Pay only, and the user sets the automation up once with a guided screen.
  - **Secondary input:** manual entry and the share sheet.
  - **Rejected:** open banking (server and third party) and FinanceKit (effectively US-only).
- **Model:** Apple Foundation Models on the iPhone itself, on iOS 26 Apple Intelligence devices. Private Cloud Compute is never used.
- **Messaging:** local notifications with a text-input reply, as in PR-016. Lock-screen content follows iOS **Show Previews**, matching the owner's PR-016 choice.
- **Background:** iOS decides when the daily recompute and nudge check runs. App Intent invocations recompute immediately.

## 4. Architecture

```
mobile/                              Expo app (TypeScript strict, development builds only)
  app/                               expo-router screens: Onboarding, Timeline, Relationship detail,
                                     Agent chat, Privacy Center, Wallet setup
  src/core/                          PURE deterministic core: no React, no I/O, no Date.now()
    model/                           Observation, Merchant, MerchantEvent, Relationship, NegativeEvent
    privacy/                         EgressRequest, EgressDecision, DeterministicPrivacyGate, AuditedPrivacyGate
    transactions/                    Wallet-intent validator (replaces the Android notification grammar)
    merchants/                       Normalization + deterministic resolver (0.80 threshold unchanged)
    habits/                          RelationshipEngine, NegativeEventEngine
    offers/                          Campaign DSL, decoder, evaluator, LocalEvidence
    agent/                           AgentComposer, AgentConversation, AgentNotifications
    time.ts, money.ts                Injected Clock; integer minor units, decimal accumulation
  src/data/                          SQLite repositories (expo-sqlite), migrations, GraphTransactions
  src/platform/                      Adapters to native modules and Expo APIs (notifications, secure storage)
  modules/
    ox-wallet-intent/                Swift: App Intent "Record Apple Pay purchase" → app storage
    ox-foundation-models/            Swift: LanguageModelSession, on-device only → TextModel
    ox-storage/                      Swift: Life Graph directory, excluded from backup
    ox-notifications/                Swift: local notifications with inline reply, daily background refresh (no push)
    ox-crypto/                       Swift: CryptoKit AES-GCM + device-only Keychain key (SummaryCipher), L-1
  test/golden/                       JSON fixtures exported from the Kotlin reference
```

Rules:

- **The core is pure.** `src/core` imports nothing from React, Expo, `src/data` or `src/platform`. Time and IDs are injected. Lint enforces this, mirroring the Kotlin `domain:*` boundary.
- **Numbers.** Amounts are integer minor units. Scores and averages use the same decimal-accumulation approach the Kotlin code adopted after PR-009's 0.79999… boundary bug. Thresholds are never "fixed" by lowering them.
- **Storage.**
  - **SQLite via `expo-sqlite`.** The schema mirrors Room v5: observations with tombstones, merchants and aliases, events, relationships and features, derived records, provenance edges with cascading delete, negative events, lead consents, egress audit and agent messages.
  - **Migrations** are explicit and versioned, with no destructive fallback.
  - **The file** lives in `Application Support/LifeGraph` (never purged by iOS), gets Data Protection `completeUntilFirstUserAuthentication` and is excluded from iCloud and device backups (`ox-storage`).
- **Navigation and UI** follow the `vercel-react-native-skills` guidance:
  - native stack and tabs (`expo-router`);
  - FlashList for every list;
  - `Pressable`;
  - native menus and modals;
  - `expo-image`;
  - Reanimated animations on transform and opacity only;
  - safe-area `contentInsetAdjustmentBehavior`;
  - no falsy `&&` rendering;
  - text always inside `<Text>`.
- **Debug model access.** The simulator and debug builds may use the on-device Foundation Models module. No loopback `fm serve` path is needed on iOS.

## 5. Parity with the Android reference

1. **Export.** A Kotlin export task in the frozen Android project (JVM tests, no app changes) writes **golden fixtures** to `mobile/test/golden/`:
   - parser and validator cases;
   - merchant normalization and resolution;
   - relationship features and states;
   - negative events;
   - every Privacy Gate matrix decision;
   - campaign decoder accept/reject reasons;
   - composer output for the Coffee Lab fixture.
2. **Check.** The TypeScript test suite (Jest) must reproduce every fixture exactly. CI fails on any difference.
3. **Diverge deliberately.** Intentional divergences, such as Wallet input replacing notification parsing, are listed explicitly in the fixture manifest and reviewed.

## 6. Installing on the owner's iPhone

Prerequisites on the Mac:

- **Xcode** from the Mac App Store, with the iOS platform, then `sudo xcode-select -s /Applications/Xcode.app`. **Not installed yet:** only the Command Line Tools are present.
- **CocoaPods** (installed by Expo prebuild tooling, or `brew install cocoapods`).
- **A Node LTS release.** v23 is present; Expo recommends an even-numbered LTS.

Install routes:

| Route | Cost | Install lasts |
| --- | --- | --- |
| `npx expo run:ios --device` with a free Apple ID (Personal Team) | Free | 7 days, then rebuild |
| EAS internal distribution or TestFlight with the Apple Developer Program | 99 USD/year | 1 year; TestFlight builds 90 days |

Notes:

- **Expo Go cannot be used**, because of the custom native modules. The app runs as a **development build**.
- **Developer Mode** must be on (Settings › Privacy & Security).
- **Communication notifications and some App Intent features** may need the paid program.

## 7. CI and repository checks

- **`ios.yml` on macOS:**
  - `tsc --noEmit`;
  - ESLint, including core-purity import rules;
  - Jest, including golden parity;
  - `expo prebuild` and an `xcodebuild` simulator build;
  - Swift module unit tests.
- **`scripts/check_mobile.py`,** run on every PR:
  - **Rejects dependencies:** analytics, crash reporting, ads or remote config (Firebase, Sentry, Amplitude, Segment, …), `expo-updates` (or requires `updates.enabled=false`), and HTTP clients (axios, …).
  - **Rejects network code:** `fetch(`, `XMLHttpRequest`, `WebSocket` or `URLSession` outside an explicitly reviewed module (none exists).
  - **Rejects remote code:** `eval` or dynamic remote code loading.
  - **Requires** a lockfile and pinned dependency versions.
  - **Requires** App Transport Security without arbitrary loads.
- **Existing Android CI** keeps running unchanged on the frozen app.

## 8. Delivery slices (each its own PR, reviewed like PR-010 to PR-016)

| Slice | Content | Done when |
| --- | --- | --- |
| **RN-0** | Expo app scaffold in `mobile/` (TypeScript strict, expo-router, development build), `check_mobile.py`, the `ios.yml` workflow, OTA updates disabled | CI green; app launches in the iOS simulator |
| **RN-1** | Pure core: model, injected clock and IDs, **Privacy Gate** with exhaustive matrix and golden parity | Every Kotlin gate decision reproduced |
| **RN-2** | Merchant normalization and resolver, relationship and negative-event engines, Coffee Lab fixture | Golden parity for features, states and negative events |
| **RN-3** | SQLite storage: schema, migrations, provenance, cascading deletion, audit | Repository contract tests ported and passing; Room-recorded operation log reproduced |
| **RN-3b** | `ox-storage` Swift module: the Life Graph lives in `Application Support/LifeGraph`, excluded from iCloud and device backups | Verified on device before RN-6 brings real purchases |
| **RN-4** | UI: timeline, relationship detail with explanations, sample mode, Privacy Center | Sample visible on the owner's iPhone |
| **RN-5** | Agent: composer, conversation, chat screen, local notifications with inline reply | The PR-014 and PR-016 behaviors reproduced |
| **RN-6** | Apple Pay App Intent and Wallet automation setup, `WALLET_SHORTCUT` validator, new-merchant confirmation, "Building your memory" card | A real Apple Pay purchase becomes an observation |
| **RN-6b** | Bank text alerts through a Shortcuts message automation; the on-device model proposes, deterministic rules validate (owner decision, 1 November 2026); needs RN-7 and redacted sample texts | A real bank text becomes a validated observation |
| **RN-7** | `ox-foundation-models` module behind `ModelRouter`, gated and validated | Summaries and answers from the on-device model; fallback without it |
| Later | Campaign DSL port, lead preview with `ox-crypto` (CryptoKit AES-GCM, Keychain key) for lead-consent ciphertext, React Native Android build if wanted | Each separately approved |
| Approved | Merchant subscriptions and real lead delivery: [lead delivery plan](lead-delivery-plan.md), slices L-1 to L-6 | L-5 waits for a pilot merchant (D7) |

## 9. Decisions still needed from the owner

1. **Approve this plan** and the guardrail 11 amendment in this PR.
2. **Install Xcode**, which only the owner can do (App Store sign-in).
3. **Signing route:** free Apple ID (7-day installs) first, or the Apple Developer Program now.
4. **Apple Pay Shortcuts automation** as the primary input, accepting Apple Pay-only coverage.
5. **Keep the on-device model gated** by the Privacy Gate (recommended).

## 10. Risks

- **Port fidelity of security-critical rules.** Mitigated by golden fixtures for every gate decision and engine output, but subtle drift (floating point, Unicode normalization, time zones) remains the top risk.
- **Supply chain.** The JavaScript dependency tree is large. Mitigated by the allowlist mindset in `check_mobile.py`, the lockfile, pinned versions and no OTA updates.
- **Expo and Apple feature coverage.** App Intents and Foundation Models need custom Swift modules, and some capabilities need the paid program.
- **Apple Pay-only coverage and iOS background timing.** Routines may look sparser, and nudges may arrive later than on Android. Thresholds must not be lowered to compensate.
- **Two codebases during transition.** The Android MVP is frozen, not maintained in parallel, which limits the drift risk to the golden fixtures.
