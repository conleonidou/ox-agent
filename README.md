# OX Agent

A private agent on your iPhone that learns your purchase routines and tells you when one changes. Your memory, the "Life Graph", is built and kept **only on the phone**. Every conclusion is reached by deterministic rules you can inspect. OX's on-device model answers your questions from those conclusions and reads the bank text messages you send it, and everything it returns is checked before it counts. Nothing is sent anywhere.

The app is React Native/Expo with strict TypeScript, in [`mobile/`](mobile/). The earlier Kotlin Android MVP was the reference implementation and is now archived (see [below](#the-android-reference)).

## What it does

- **Learns routines from Apple Pay.** After you set up a Shortcuts Wallet automation once, each Apple Pay purchase passes its merchant and amount to the app. It records only from setup onward: iOS lets no app read past purchases, messages or other apps' notifications.
- **Asks before it learns a new place.** A name seen for the first time waits until you confirm it, so the agent never guesses who you paid.
- **Explains itself.** Each place shows its conclusion in plain words, how confident the agent is, why it thinks so, and the purchases behind it. You can remove any purchase that isn't yours, and the conclusion is recalculated.
- **Reads bank text messages, optionally.** With a Shortcuts Message automation for your bank, OX's on-device model reads each message and proposes the purchase; OX keeps it only if the merchant, amount and currency all appear in the message.
- **Answers in its own words.** OX's on-device model answers your questions from the facts the deterministic engines worked out; answers that use other numbers or places are replaced by OX's standard answer. Where the model is unavailable, OX answers with fixed sentences.
- **Talks to you.** It sends a nudge when a routine lapses, a weekly summary, and answers about any place by name. This happens in the app or as local notifications you can reply to, which you turn on in Privacy.
- **Has a fictional Coffee Lab sample** you can explore without touching your own memory.

## Privacy architecture

The permanent guardrails are in [`AGENTS.md`](AGENTS.md). In short:

- **Local-first:** observations, relationships, provenance and the conversation live in a SQLite database in `Application Support/LifeGraph`, which is excluded from iCloud and device backups.
- **Deterministic core:** `mobile/src/core` is pure TypeScript: no React, storage, platform or network imports, and time and IDs are injected. It covers merchant resolution, habit and negative-event engines, the agent composer and the Privacy Gate.
- **The Privacy Gate denies by default.** Any outbound action needs a typed purpose, destination and payload class, and fresh, exact consent where required. No remote protocol is enabled.
- **No networking, analytics or remote code.** Expo over-the-air updates are disabled. `scripts/check_mobile.py` rejects network APIs, telemetry SDKs, unpinned dependencies and any remote URL other than the reviewed iCloud shortcut link.
- **Deletion propagates:** removing a purchase removes everything derived from it.

## Build and run

You need macOS with Xcode, Node 24 (`mobile/.nvmrc`) and CocoaPods. The app uses development builds; Expo Go is not used.

```bash
cd mobile && npm ci
```

```bash
cd mobile && npx expo run:ios
```

```bash
cd mobile && npm run check
```

```bash
python3 scripts/check_mobile.py
```

`npm run check` runs the type check, lint (including the core-purity and monochrome-design rules) and Jest, including **golden parity** against fixtures exported from the archived Kotlin reference ([`mobile/test/golden/`](mobile/test/golden/README.md)).

Running on your own iPhone needs your Apple signing team in Xcode. To record Apple Pay purchases, follow the in-app **Apple Pay recording** guide; for the optional ready-made shortcut, see [docs/apple-pay-shortcut.md](docs/apple-pay-shortcut.md).

## Status

Delivery follows the slices in the [iOS architecture plan](docs/ios-architecture-plan.md). Each slice has a report in `docs/`.

| Slice | What it delivered |
| --- | --- |
| [RN-0](docs/RN-0-report.md) | Expo app, CI and the privacy and supply-chain scan |
| [RN-1](docs/RN-1-report.md) | Pure core and the Privacy Gate, with golden parity |
| [RN-2](docs/RN-2-report.md) | Merchant resolver, habit and negative-event engines |
| [RN-3](docs/RN-3-report.md), [RN-3b](docs/RN-3b-report.md) | SQLite Life Graph (Kotlin schema v5), excluded from backups |
| [RN-4](docs/RN-4-report.md) | Timeline, explanations, Coffee Lab sample, Privacy Center |
| [RN-5](docs/RN-5-report.md) | Agent conversation, chat, local notifications with inline reply |
| [RN-6](docs/RN-6-report.md) | Apple Pay recording through an App Intent, "Building your memory" |
| [L-1](docs/L-1-report.md) | Local merchant subscriptions: review the exact text, opt in, encrypted on the phone; nothing is sent |
| [RN-7](docs/RN-7-report.md) | OX's on-device model answers from deterministic facts, and reads bank text messages; every output is validated |
| [L-2](docs/L-2-report.md) | `lead.v1` payload and digest, deletion requests in the Privacy Gate, signed partner catalog, HPKE sealing; still nothing is sent |
| [Campaigns](docs/campaign-port-report.md) | Campaign DSL, strict decoder and evaluator in TypeScript, with golden parity (498 decoder verdicts, 2,288 evaluations) |

**Next:**
- **L-3 and L-4, lead delivery.** The relay and the single transport module from the approved [lead delivery plan](docs/lead-delivery-plan.md); real delivery also waits for a pilot merchant.

## Repository layout

| Path | Contents |
| --- | --- |
| `mobile/` | The iPhone app: `src/core` (deterministic core), `src/data` (SQLite repositories), `src/app` (screens), `src/ui` (monochrome shadcn-style kit), `modules/` and `intents/` (Swift Expo modules) |
| `docs/` | Plans and reports for each slice, and the [lessons learned from the Android MVP](docs/android-mvp-lessons-learned.md) |
| `scripts/` | The repository secret and egress scan, the mobile privacy and supply-chain scan, and the owner's partner-catalog tool |

## The Android reference

The Kotlin Android MVP (PR-001 to PR-016) was frozen on 31 October 2026 and served as the reference implementation: its tests exported the golden fixtures the TypeScript core reproduces. Once every component the iPhone uses had golden parity (campaign evaluation was the last), it was **archived on 1 November 2026**:

- **The code is kept at the git tag `android-mvp-final`**, the last `main` commit that contains it. Check out that tag to build it (JDK 17, Android SDK 36) or to extend a fixture.
- **Its behaviour stays enforced** through the frozen fixtures in [`mobile/test/golden/`](mobile/test/golden/README.md).
- **What it taught** is in [Android MVP lessons learned](docs/android-mvp-lessons-learned.md).
