# OX Agent mobile (iPhone, React Native/Expo)

The repository guardrails in `../AGENTS.md` apply first. The plan is `../docs/ios-architecture-plan.md`; the frozen Kotlin Android MVP is the reference (`../docs/android-mvp-lessons-learned.md`).

## Non-negotiables

- **`src/core` is pure TypeScript.** No React, Expo, storage, platform or network imports. Time and IDs are injected. ESLint enforces this.
- **No networking.** No `fetch`, `XMLHttpRequest`, `WebSocket` or HTTP client libraries. `scripts/check_mobile.py` enforces this.
- **No server-supplied code.** Expo/EAS **over-the-air updates stay disabled** (`updates.enabled: false`), and `expo-updates` must not be added.
- **No analytics, crash reporting, ads or remote config SDKs.**
- **Native code** only as Swift Expo modules in `modules/`, for platform capabilities.

## Working with Expo

- Expo changes every SDK. Check the `expo` major version in `package.json` and use the matching versioned docs (`https://docs.expo.dev/versions/v<major>.0.0/`) instead of memory.
- **Installing packages:**
  - add them with `npx expo install <package>` for SDK-compatible versions;
  - never force with `--force` or `--legacy-peer-deps`;
  - check every new dependency against the rules above.
- **Native folders:** `ios/` is generated (Continuous Native Generation) and git-ignored. Configure through `app.json` and config plugins.
- **Development builds only:** `npx expo run:ios`. Expo Go is not used.
- **Node:** use Node 24 LTS (`.nvmrc`).

## Commands

```bash
npm run check        # typecheck + lint + tests
npx expo run:ios     # development build in the iOS simulator
python3 ../scripts/check_mobile.py
```

Follow the `vercel-react-native-skills` guidance for UI: FlashList, Pressable, native navigators, expo-image, and Reanimated on transform and opacity only.
