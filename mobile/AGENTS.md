# OX Agent mobile (iPhone, React Native/Expo)

The repository guardrails in `../AGENTS.md` apply first. The plan is `../docs/ios-architecture-plan.md`; the Kotlin Android MVP that served as the reference is archived at the tag `android-mvp-final` (`../docs/android-mvp-lessons-learned.md`); its behaviour is kept as the frozen golden fixtures in `test/golden/`.

## Non-negotiables

- **`src/core` is pure TypeScript.** No React, Expo, storage, platform or network imports. Time and IDs are injected. ESLint enforces this.
- **No networking.** No `fetch`, `XMLHttpRequest`, `WebSocket` or HTTP client libraries. `scripts/check_mobile.py` enforces this. The one reviewed exception is `modules/ox-places`, the only code allowed to import MapKit, which asks Apple Maps for the shops near a visit after its own deterministic check (`../docs/place-lookup-design.md`) and draws the home map of places, whose tiles load only after the `MAP_DISPLAY` check allows it (`../docs/places-map-design.md`).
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

## Design system: monochrome, shadcn/ui conventions

- **Black, white and grey only** (owner decision, 31 October 2026), in light and dark mode. No accent, status or brand colors. Destructive actions are emphasised by weight and wording, not red.
- **Semantic tokens only.** Use `useTheme()` from `src/ui`: `background`, `foreground`, `card`, `muted`, `mutedForeground`, `border`, `primary`, `secondary` and the rest, following shadcn/ui's neutral theme.
  - **Raw colors** are allowed only in `src/ui/theme.ts`; ESLint rejects hex, `rgb()`/`hsl()`/`oklch()` and color names elsewhere.
  - **A test** fails if any token is not a pure grey.
- **Components follow shadcn/ui's vocabulary and rules,** reimplemented in React Native, because shadcn/ui itself is web-only (DOM and Tailwind):
  - Card is composed as `CardHeader`/`CardTitle`/`CardDescription`/`CardContent`/`CardFooter`;
  - use `Badge` instead of custom labels and `Separator` instead of ad-hoc lines;
  - lay out with `gap`, not margins between siblings;
  - prefer component variants over one-off styles.
- **The shadcn skill** (`.claude/skills/shadcn`) is the design reference. Its CLI (`npx shadcn …`) does not apply to this Expo app.
- **Native navigation chrome** (headers, large titles) uses iOS defaults, which are already monochrome. Setting a custom `headerStyle` background hides the large title on iOS 27.

Follow the `vercel-react-native-skills` guidance for UI: FlashList, Pressable, native navigators, expo-image, and Reanimated on transform and opacity only.
