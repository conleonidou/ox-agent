# OX Agent

A private agent on your iPhone that learns your purchase routines and tells you when one changes. Your memory, the "Life Graph", is built and kept **only on the phone**. Every conclusion is reached by deterministic rules you can inspect. OX's on-device model answers your questions from those conclusions and reads the bank text messages you send it, and everything it returns is checked before it counts. Nothing about your purchases is sent anywhere. Two things leave the phone, and you can turn each off: the position of a visit, sent to Apple Maps to name the shops nearby, and the map images iOS loads from Apple to draw the home map of your places.

**[See the app, screen by screen](docs/app-guide.md)**, with screenshots from an iPhone.

The app is React Native/Expo with strict TypeScript, in [`mobile/`](mobile). The earlier Kotlin Android MVP was the reference implementation and is now archived (see [below](#the-android-reference)).

## What it does

- **Learns routines from Apple Pay.** After you set up a Shortcuts Wallet automation once, each Apple Pay purchase passes its merchant and amount to the app. It records only from setup onward: iOS lets no app read past purchases, messages or other apps' notifications.
- **Asks before it learns a new place.** A name seen for the first time waits until you confirm it, so the agent never guesses who you paid.
- **Explains itself.** Each place shows its conclusion in plain words, how confident the agent is, why it thinks so, and the purchases behind it. You can remove any purchase that isn't yours, and the conclusion is recalculated.
- **Reads bank text messages, optionally.** With a Shortcuts Message automation for your bank, OX's on-device model reads each message and proposes the purchase; OX keeps it only if the merchant, amount and currency all appear in the message.
- **Answers in its own words.** OX's on-device model answers your questions from the facts the deterministic engines worked out; answers that use other numbers or places are replaced by OX's standard answer. Where the model is unavailable, OX answers with fixed sentences.
- **Briefs you on Home.** OX's card shows the latest routine change, or a summary of your places in OX's own words, checked like any answer.
- **Records visits, optionally.** With Always and Precise location, iOS tells OX when you stay somewhere. OX keeps each visit on the phone for a year, asks Apple Maps for the shops nearby (one position, nothing else, after a deterministic, audited check) and names the shop when an Apple Pay purchase during the visit confirms it. Visits don't change routines yet.
- **Talks to you.** It sends a nudge when a routine lapses, a weekly summary, and answers about any place by name. This happens in the app or as local notifications you can reply to, which you turn on in Privacy.
- **Has a fictional Coffee Lab sample** you can explore without touching your own memory.
- **Prepares partner subscriptions, without sending them.** For a place in the signed partner catalog, you can review and edit the exact text you'd share and subscribe. The choice is stored encrypted on the phone; no delivery is connected.

## Privacy architecture

The permanent guardrails are in [`AGENTS.md`](AGENTS.md). In short:

- **Local-first:** observations, relationships, provenance and the conversation live in a SQLite database in `Application Support/LifeGraph`, which is excluded from iCloud and device backups.
- **Deterministic core:** `mobile/src/core` is pure TypeScript: no React, storage, platform or network imports, and time and IDs are injected. It covers merchant resolution, habit and negative-event engines, the agent composer and the Privacy Gate.
- **The Privacy Gate denies by default.** Any outbound action needs a typed purpose, destination and payload class, and fresh, exact consent where required. No remote protocol is enabled.
- **No networking, analytics or remote code.** Expo over-the-air updates are disabled. `scripts/check_mobile.py` rejects network APIs, telemetry SDKs, unpinned dependencies and any remote URL other than the reviewed iCloud shortcut link.
- **One reviewed exception: shop lookup.** `mobile/modules/ox-places` is the only code allowed to import MapKit. It sends one visit position and a radius to Apple Maps, only after its own deterministic check (`mobile/src/core/privacy/place-lookup.ts`) allows it, and every decision is written to the local audit log without the position ([design](docs/place-lookup-design.md)). The same module draws the home map, created only after the `MAP_DISPLAY` check allows it; only map tiles are fetched and the pins stay local ([design](docs/places-map-design.md)).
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

Running on your own iPhone needs your Apple signing team in Xcode; with a free Apple account, iOS stops the app after 7 days until you install it again. To record Apple Pay purchases, follow the in-app **Apple Pay recording** guide; for the optional ready-made shortcut, see [docs/apple-pay-shortcut.md](docs/apple-pay-shortcut.md).

## Status

Delivery follows the slices in the [iOS architecture plan](docs/ios-architecture-plan.md). Each slice has a report in [`docs/reports/`](docs/reports/); later changes are described in their pull requests.

| Slice | What it delivered |
| --- | --- |
| [RN-0](docs/reports/RN-0-report.md) | Expo app, CI and the privacy and supply-chain scan |
| [RN-1](docs/reports/RN-1-report.md) | Pure core and the Privacy Gate, with golden parity |
| [RN-2](docs/reports/RN-2-report.md) | Merchant resolver, habit and negative-event engines |
| [RN-3](docs/reports/RN-3-report.md), [RN-3b](docs/reports/RN-3b-report.md) | SQLite Life Graph (Kotlin schema v5), excluded from backups |
| [RN-4](docs/reports/RN-4-report.md) | Timeline, explanations, Coffee Lab sample, Privacy Center |
| [RN-5](docs/reports/RN-5-report.md) | Agent conversation, chat, local notifications with inline reply |
| [RN-6](docs/reports/RN-6-report.md) | Apple Pay recording through an App Intent, "Building your memory" |
| [L-1](docs/reports/L-1-report.md) | Local merchant subscriptions: review the exact text, opt in, encrypted on the phone; nothing is sent |
| [RN-7](docs/reports/RN-7-report.md) | OX's on-device model answers from deterministic facts, and reads bank text messages; every output is validated |
| [L-2](docs/reports/L-2-report.md) | `lead.v1` payload and digest, deletion requests in the Privacy Gate, signed partner catalog, HPKE sealing; still nothing is sent |
| [Campaigns](docs/reports/campaign-port-report.md) | Campaign DSL, strict decoder and evaluator in TypeScript, with golden parity (498 decoder verdicts, 2,288 evaluations) |
| PRs #32–#34, #37 | Apple Pay purchases OX could not read, the collapsing Home title, and the Set up OX card |
| [Visits V-1](docs/visits-design.md) (PR #36) | Visit recording through iOS `CLVisit`, kept on the phone for a year, deletable |
| PR #38, #43 | The Home briefing in OX's own words |
| [Shop lookup L-1 to L-3](docs/place-lookup-design.md) (PRs #40–#42) | Full-precision visits, Recent visits, nearby shops from Apple Maps behind an audited check, and the shop named when an Apple Pay purchase confirms it |
| [Visits V-2](docs/visits-design.md) (PR #45) | Where each place is, learned from two Apple Pay purchases made during visits; a Visits card on the place with **Not me**; unmatched visits deleted after 30 days |
| [The OX model](docs/reports/OX-model-trial-report.md) (PR #47) | OX's own on-device model, built on LFM3-1.7B (LFM2.5-1.2B-Instruct until 9 November 2026) and run with MLX, behind the same answer instructions and checks. For bank messages, fixed rules read the money and the model names the merchant. Now the default, with the built-in model as fallback |

**Next:**
- **Visits V-1b and V-3:** a Shortcuts fallback for visit delivery, and OX mentioning visit counts once V-2 has run on the iPhone for a few weeks ([visits design](docs/visits-design.md)).
- **Lead delivery L-3 and L-4:** the relay and the single transport module from the approved [lead delivery plan](docs/lead-delivery-plan.md). Real delivery also waits for a pilot merchant.

## Repository layout

| Path | Contents |
| --- | --- |
| `mobile/` | The iPhone app: `src/core` (deterministic core), `src/data` (SQLite repositories), `src/state` (memory and app state), `src/app` (screens), `src/ui` (monochrome shadcn-style kit), `modules/` (Swift Expo modules: storage, notifications, the on-device model, location, places, crypto) and `intents/` (App Intents for Shortcuts) |
| `docs/` | The [app guide](docs/app-guide.md), design documents and plans; `docs/reports/` for the iPhone slices; `docs/android/` for the archived Android MVP's plans and reports, with its [lessons learned](docs/android-mvp-lessons-learned.md) |
| `scripts/` | The repository secret and egress scan, the mobile privacy and supply-chain scan, and the owner's partner-catalog tool |

## The Android reference

The Kotlin Android MVP (PR-001 to PR-016) was frozen on 31 October 2026 and served as the reference implementation: its tests exported the golden fixtures the TypeScript core reproduces. Once every component the iPhone uses had golden parity (campaign evaluation was the last), it was **archived on 1 November 2026**:

- **The code is kept at the git tag `android-mvp-final`**, the last `main` commit that contains it. Check out that tag to build it (JDK 17, Android SDK 36) or to extend a fixture.
- **Its behaviour stays enforced** through the frozen fixtures in [`mobile/test/golden/`](mobile/test/golden/README.md).
- **What it taught** is in [Android MVP lessons learned](docs/android-mvp-lessons-learned.md).
