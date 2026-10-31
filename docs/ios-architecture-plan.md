# OX Agent for iPhone — architecture plan (proposal)

Status: **proposal, for the owner's approval**. Nothing here is implemented. It refines RFC v0.4 for a second platform and must not weaken any guardrail in `AGENTS.md`. Approving it is the explicit architecture decision that guardrail 11 requires for the language and code-sharing choice.

## 1. Goal

Run OX Agent on the owner's iPhone, installed directly from Xcode or TestFlight without App Store publication. It should keep the same privacy model as Android:

- personal intelligence stays on the device;
- deterministic logic is authoritative;
- the model is optional and advisory;
- every egress goes through the Privacy Gate.

## 2. Constraints carried over from Android

| Guardrail | Consequence on iOS |
| --- | --- |
| 1 Local-first | No server, no cloud sync of the Life Graph, no aggregator that receives transactions. |
| 2 Deterministic first | Parsing, merchant resolution, habits, negative events, campaigns and privacy stay deterministic, and ideally the **same code** as Android. |
| 3–4 Gate is the authority | The same typed Privacy Gate, with the same deny-by-default matrix and the same tests. |
| 5 No hidden networking | iOS has no install-time internet permission. CI must still reject networking code outside reviewed modules. |
| 6–8 Provenance, uncertainty, deletion | Same storage model: observations, derived records, provenance edges, cascading deletion. |
| 11 Language | **This document is the decision point** (section 5). |
| 12 Optional model | Apple Foundation Models behind the existing `ModelRouter` and `TextModel` contract, with deterministic fallback. |
| 13 Credentials outside models | Keychain and Secure Enclave keys held by platform code, never passed to the model. |

## 3. iOS platform realities

### 3.1 Where purchases come from (the main difference)

Android observes **bank notifications** through `NotificationListenerService`. **iOS gives apps no way to read other apps' notifications**, so the core Android input does not port.

| Source | Coverage | Local? | Verdict |
| --- | --- | --- | --- |
| **Shortcuts "Wallet transaction" automation** (iOS 17+) runs an OX Agent App Intent with merchant, amount and card | Apple Pay taps only, not physical card or online use | Yes | **Primary source** |
| Manual entry and share sheet (receipt text) | Anything the user enters | Yes | Secondary source |
| FinanceKit | Apple Card, Apple Cash and Savings only; entitlement; effectively US-only | Yes | Not useful in Cyprus |
| Open banking (PSD2) via an aggregator | Full bank coverage | **No**: server plus third party | Rejected (guardrails 1 and 5) |

Consequences:

- **New signal source.** The App Intent receives structured fields, not notification text. It adds `SignalSource.WALLET_SHORTCUT`, and a deterministic validator replaces the notification grammar. Unresolved merchants go to the existing resolver and stay unresolved when ambiguous (guardrail 7).
- **Automation setup is manual.** iOS does not let an app create the automation itself. The user creates it once; we can provide a shared Shortcut and a guided setup screen.
- **Coverage is narrower than Android.** Routines show up only for merchants paid with Apple Pay. The UI must say so rather than imply full coverage.

### 3.2 Model

**Apple Foundation Models** run on the device itself: iOS 26 on Apple Intelligence devices, iPhone 15 Pro and newer. This is the same model the owner already runs with `fm serve` on the Mac. On iPhone no network hop is needed, so the debug loopback exception does not apply.

- The adapter calls only the on-device model. Private Cloud Compute is never used, matching the Android `system`-only pin.
- It plugs in as a `TextModel` implemented in Swift and passed into the shared `ModelRouter`, which keeps the same Privacy Gate classification (`MODEL_PROVIDER`), validation, timeout and fallback.
- Gate policy question for approval: an on-device model never leaves the phone. Keeping it classified as `MODEL_PROVIDER` (gated and audited) is the safer default and keeps one code path. Recommendation: **keep it gated**.

### 3.3 Messaging the user

This is the iOS counterpart of PR-016:

- local notifications (`UNUserNotificationCenter`);
- a text-input reply action (`UNTextInputNotificationAction`);
- **communication notifications** (the agent's name and avatar) via `INSendMessageIntent`, which needs the Communication Notifications capability and may require the paid developer program;
- lock screen: iOS **Show Previews** (Always / When Unlocked / Never) plays the role of Android's sensitive-notifications setting, matching the owner's PR-016 decision to follow the phone's setting.

### 3.4 Background work

`BGAppRefreshTask` runs the daily recomputation and nudge check **when iOS chooses**, typically about daily but not at a fixed time. App Intent invocations (new transactions) also trigger recomputation immediately.

### 3.5 Storage and secrets

- **Database:** SQLite through Room's Kotlin Multiplatform support (preferred, since it shares the schema, migrations and provenance transactions with Android) or SQLDelight. The file is protected with Data Protection class `completeUntilFirstUserAuthentication`.
- **`SummaryCipher`:** AES-GCM via CryptoKit, with the key in the Keychain, matching Android Keystore semantics.
- **Backups:** excluded from iCloud backup, matching `allowBackup=false` on Android.

## 4. Installing without the App Store

| Route | Cost | Install lasts | Notes |
| --- | --- | --- | --- |
| Xcode + free Apple ID (Personal Team) | Free | 7 days, then rebuild | Up to 3 apps; some capabilities unavailable (likely communication notifications) |
| Apple Developer Program + Xcode or TestFlight | 99 USD/year | 1 year; TestFlight builds 90 days | All capabilities; over-the-air installs; internal testers need no review |

Requirements:

- a Mac with Xcode (available);
- **Developer Mode** enabled on the iPhone (Settings › Privacy & Security);
- an Apple Intelligence-capable iPhone for the model features. The app works without one; the summaries are simply absent.

## 5. Code-sharing options (guardrail 11 decision)

The deterministic core is about 2,400 lines of pure Kotlin in `core:model` and `domain:*`. Measured JVM-only dependencies:

| Dependency | Used in | Multiplatform replacement |
| --- | --- | --- |
| `java.time` (`Instant`, `Clock`, `Duration`, zones, formatter) | model, lifegraph, transactions, habits, privacy, offers, agent | `kotlin.time` (`Instant`, `Clock`, `Duration`) plus `kotlinx-datetime` for zones |
| `java.security.MessageDigest` (SHA-256) | transactions, privacy | A small `expect`/`actual` (CryptoKit on iOS) or a vetted multiplatform hash library |
| `java.text.Normalizer` | transactions, merchantresolver | `expect`/`actual` (Foundation string folding on iOS) with shared golden tests |
| `java.util.Locale` | transactions, merchantresolver, agent | Kotlin's locale-invariant `lowercase()`/`uppercase()` |
| `java.util.UUID` | model, habits | `kotlin.uuid.Uuid` |

### Options

| | A. Kotlin Multiplatform core + SwiftUI | B. Swift rewrite | C. React Native / Expo | D. Rust core |
| --- | --- | --- | --- | --- |
| Single source of truth for deterministic rules | **Yes** | No (two copies) | Only if the core stays Kotlin or Rust underneath | Yes |
| New language or runtime | None for the core; Swift for UI | Swift | TypeScript plus the JS runtime | Rust plus FFI (UniFFI) |
| Guardrail 11 impact | Smallest (same language) | Medium | Large | Largest (explicitly deferred) |
| Native iOS integrations (App Intents, notifications, Foundation Models, BGTask) | Native Swift | Native Swift | Native modules needed anyway | Native Swift |
| Android impact | Domain modules become multiplatform; Android code unchanged | None | UI rewrite or two UIs | Core rewrite |
| Test reuse | Existing JVM tests run against shared code | Must be ported | Partial | Must be ported |
| Effort to first iPhone build | Medium | High | High | Highest |

**Recommendation: A, Kotlin Multiplatform for `core:model` and `domain:*`, with a SwiftUI app.**

- **One implementation** of the Privacy Gate, habits, provenance rules and agent composer is the strongest privacy guarantee. Two copies drift, and a drifted gate is a security bug.
- **It keeps Kotlin**, so guardrail 11 changes the least. The JNI, UniFFI, C++ and Rust bans are untouched, because Kotlin/Native needs none of them.
- **iOS-only capabilities** stay in idiomatic Swift, behind the existing ports: `TextModel`, `MessagePoster`, `SummaryCipher`, repositories.

**React Native / Expo** (option C) would give one TypeScript UI for both platforms, and the `vercel-react-native-skills` guidance would then apply. But the trusted core would still have to live in Kotlin or Rust underneath, through native modules. It adds a JavaScript runtime and a third language, and it would mean rewriting the existing Compose UI. It is not recommended now; it could be revisited if UI duplication becomes the main cost.

## 6. Proposed structure (option A)

```
shared (Kotlin Multiplatform: android, iosArm64, iosSimulatorArm64)
  core:model, domain:lifegraph, domain:privacy, domain:offers,
  domain:habits, domain:merchantresolver, domain:agent
  domain:transactions → Android notification grammar stays androidMain;
                        the shared parts (normalization, hashing) move to commonMain
  core:database (Room KMP) → shared schema, migrations, GraphTransactions

android (unchanged UI and platform code)
  app, feature:*, platform:notifications, platform:genai, core:security

ios (new Xcode project, SwiftUI)
  OXAgent app        → screens equivalent to the timeline, relationship detail, chat, Privacy Center
  WalletIntent       → App Intent "Record Apple Pay purchase" (Shortcuts automation)
  FoundationModels   → TextModel implementation (on-device only)
  Notifications      → MessagePoster with communication notifications and reply
  Security           → SummaryCipher (CryptoKit + Keychain)
  Background         → BGAppRefreshTask → recompute → AgentNotifications.postPending()
```

## 7. Delivery slices (each its own PR, reviewed like PR-010 to PR-016)

1. **iOS-0: multiplatform core, no iOS UI.** Convert `core:model` and `domain:*` to Kotlin Multiplatform, replace the JVM-only APIs listed above, and keep every existing test green on the JVM. Add `iosSimulatorArm64` compilation and run the shared tests on a macOS CI runner. The Android app must behave identically, with no schema change.
2. **iOS-1: SwiftUI shell plus sample.** An Xcode project consuming the shared framework, showing the Coffee Lab fixture through the shared pipeline: timeline, relationship detail, explanations. Installed on the owner's iPhone with a free Apple ID.
3. **iOS-2: storage.** Room Kotlin Multiplatform (or SQLDelight) on iOS with the same schema and migrations, Data Protection, CryptoKit `SummaryCipher`, and deletion propagation tests on the iOS simulator.
4. **iOS-3: Apple Pay input.** The App Intent, the `WALLET_SHORTCUT` source and validator, guided automation setup, and honest coverage messaging.
5. **iOS-4: on-device model.** A Foundation Models `TextModel` (on-device only), gated and validated as on Android.
6. **iOS-5: agent messaging.** Local communication notifications with inline reply, and `BGAppRefreshTask` scheduling.

CI additions:

- a macOS job for shared iOS tests and the Xcode build;
- checks that reject networking frameworks (`URLSession`, `Network`) outside reviewed iOS modules, mirroring `checkRepository`.

## 8. Decisions requested from the owner

1. **Approve option A** (Kotlin Multiplatform core plus SwiftUI) as the guardrail 11 decision, or choose B, C or D.
2. **Approve the Apple Pay Shortcuts automation** as the primary iOS input, accepting Apple Pay-only coverage. Open banking stays out because it would need a server and a third party.
3. **Keep the on-device model gated** by the Privacy Gate (recommended), or treat it as local processing.
4. **Signing route:** start with the free Personal Team (7-day installs), or join the Apple Developer Program for TestFlight and communication notifications.
5. **Order:** start iOS-0 now, or after PR-016 merges and real Cyprus bank sources are validated on Android.

## 9. Risks and open questions

- **Kotlin/Native and Room KMP maturity.** Build times and Room's iOS support need a spike in iOS-0 and iOS-2. SQLDelight is the fallback.
- **The `Normalizer` replacement** must give identical merchant normalization on both platforms. Shared golden tests are required before iOS-3.
- **Apple Pay-only coverage** may make routines look sparser than on Android. The confidence thresholds must not be lowered to compensate (guardrail 7).
- **Background timing** is less predictable than WorkManager, so nudges may arrive later than on Android.
- **Free provisioning** expires every 7 days, and some capabilities need the paid program.
- **macOS CI** costs more than Linux runners.
