# RN-0 implementation report: Expo scaffold

Implemented on 31 October 2026 on `claude/rn-0-expo-scaffold`, built on the plan branch of PR #9 so the guardrail 11 amendment is in history. It follows slice RN-0 of the [iOS plan](ios-architecture-plan.md).

## Implemented

- **App.** `mobile/`: Expo SDK 58 (React Native 0.88, React 19.3, TypeScript 6 strict), with expo-router routes in `src/app`.
  - `app.json` sets name "OX Agent", bundle ID `com.personalagent.oxagent`, iOS as the only platform, and **`updates.enabled: false`** (no OTA code).
  - Started from the minimal `blank-typescript` template.
- **Template files removed.** Three files were removed after reading them:
  - `.claude/settings.json`, which silently enabled an Expo plugin for Claude Code;
  - Expo's template `LICENSE`, covering boilerplate that was replaced;
  - Android and web assets.
  - The template `AGENTS.md` was rewritten. It recommended `eas update` OTA updates, which guardrails 5 and 9 forbid. It now defers to the repository guardrails.
- **Pure core.** `src/core/time.ts` provides an injected `Clock` and a `Duration.toDays()`-equivalent with tests. ESLint forbids, in `src/core`:
  - React, Expo, data, platform and UI imports;
  - `Date.now()`, `new Date()` and `Math.random()`;
  - `fetch`, `XMLHttpRequest` and `WebSocket`.
- **`scripts/check_mobile.py`.** It rejects:
  - analytics, crash-reporting, ads, remote-config, OTA (`expo-updates`) and HTTP-client dependencies;
  - unpinned, git or URL dependency versions, and a missing lockfile;
  - OTA updates, an update URL, ATS arbitrary loads, or platforms other than iOS;
  - `fetch(`, `XMLHttpRequest`, `WebSocket`, `URLSession`, `NWConnection`, `eval(` and `new Function(` in `src/` and `modules/`.
- **CI.** `.github/workflows/ios.yml`:
  - Linux job: mobile scan, `npm ci`, typecheck, lint and Jest.
  - macOS job: `expo prebuild`, `pod install`, then an unsigned `xcodebuild` simulator build of `OXAgent.xcworkspace` / `OXAgent`.
- **Existing Android checks.** `check_architecture.py` and `check_repository.py` now skip `node_modules` and the generated `mobile/ios`, `mobile/android` and `mobile/.expo`. These are third-party or generated, git-ignored, and not repository sources; React Native's own Android manifests and Kotlin had tripped the Android rules. Spotless excludes `mobile/**`. No Android rule was loosened.

## Dependency hygiene

- **No forced resolutions.** Packages were added only with `npx expo install`. A peer conflict (expo-router's web-only dependencies pulled `react-dom` 19.3.1 against SDK 58's React 19.3.0) was fixed by installing the SDK-matched `react-dom` 19.3.0, not with `--force` or `--legacy-peer-deps`.
- **Install scripts stay blocked.** npm 11 blocked install scripts for `@parcel/watcher`, `fsevents` and `unrs-resolver` (dev tooling), and they were left blocked. Typecheck, lint, tests and the iOS build work without them.

## Environment set up on the owner's Mac

- **Xcode 27.2:** the license was accepted by the owner; first-launch components and the iOS 27.2 simulator platform were installed.
- **Node 24.22.2 LTS** via `brew install node@24`, keg-only, so the default `node` 23 is unchanged. Expo SDK 58 does not support Node 23. `mobile/.nvmrc` pins 24.
- **CocoaPods 1.17** via Homebrew.

## Validation

- **`npm run check`** (typecheck, lint, Jest): pass, 2 tests.
- **Core-purity lint, mutation-tested:** importing `react-native` and `expo-constants`, `Date.now()`, `new Date()`, `Math.random()` and `fetch` in `src/core` all produced errors.
- **`python3 scripts/check_mobile.py`:** pass. Mutation-tested with a Sentry dependency, a git dependency, OTA enabled, `fetch` in UI code and `URLSession` in a Swift module; all rejected.
- **Android checks:** `check_architecture.py` and `check_repository.py` pass with `node_modules` present.
- **`npx expo-doctor`:** 20/20 checks passed.
- **`npx expo run:ios`:** Build Succeeded (0 errors). The app launched on the iPhone 18 Pro simulator showing "OX Agent / What My Agent Knows" ([screenshot](screenshots/RN-0-simulator.png)).
  - The first auto-selected simulator, a new "iPhone Duo" device type, rendered a black screen and could not be screenshotted, so the standard iPhone 18 Pro was used.
- **Not run locally:** the macOS CI job's exact `xcodebuild` command. It is validated by GitHub Actions on this PR. The workspace and scheme names were confirmed locally.

## Next

RN-1: port the Privacy Gate and core model to TypeScript with golden fixtures exported from the Kotlin reference.
