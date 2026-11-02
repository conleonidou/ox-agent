# RN-4 implementation report: timeline, relationship detail, sample mode and Privacy Center

Implemented on 31 October 2026 on `claude/rn-4-ui`, stacked on RN-3b (PR #14). It follows slice RN-4 of the [iOS plan](../ios-architecture-plan.md) and reproduces the Android journey (`IntelligenceJourneyContract`) on iOS.

## Implemented

- **`core/presentation.ts`,** ported from Kotlin's `IntelligencePresentation`: dates, intervals, confidence, labels, recency and the deterministic "Why this conclusion?" explanation. The explanation is derived from the stored relationship and its supporting events, never from a model.
- **`data/sample.ts`:** the Coffee Lab sample (`coffee-lab-weekly-v1`).
  - It loads into its own database file (`coffee-lab-sample.db`), never into personal memory.
  - It resolves the merchant with the RN-2 resolver and recomputes with the RN-2 engines.
  - It is idempotent.
- **`state/life-graph.tsx`:** a provider that switches between personal memory and the sample, and opens each store once.
- **Screens** (`expo-router`, native stack with large titles, FlashList, monochrome shadcn-style components plus a new `Button`):
  - **Timeline:** an empty state that offers the sample, a relationship card per merchant, a sample banner with "Back to my memory", and an error state with retry.
  - **Relationship detail:** the explanation, any missed purchase with its caveat, pattern details, and supporting purchases newest first, each linked to its source observation.
  - **Privacy Center,** rewritten for this iOS build. It states only what is true now: on-device only, no networking code, excluded from backups, deterministic conclusions, a separate sample, and no source connected yet.
- **Dependency:** `@shopify/flash-list` 2.3.2 (SDK-pinned, no network code).

## Tests

- **`data/sample.test.ts`:**
  - The sample reaches Android's values: "Regular customer · Lapsed", 8 purchases in 90 days, "Gap at evaluation: 35 days", 8 events and observations, 0.98 extraction confidence, 80% relationship confidence, a 35-day high-severity missed purchase, and observation `txn-008`.
  - The explanation sentence matches.
  - Reloading changes nothing.
- **Presentation formatting** matches the Kotlin helpers.

## Validation

- **iPhone 18 Pro simulator** (development build, fresh install), walking the Android journey:
  - empty personal memory;
  - Explore Coffee Lab sample;
  - timeline card;
  - detail screen with the explanation and the `txn-008` evidence;
  - back to an empty personal memory;
  - Privacy Center, checked in light and dark mode.
- `cd mobile && npm run check`: typecheck, lint and Jest; all suites pass.
- **Not yet done:** the plan's "on the owner's iPhone" needs the owner's signing team (Xcode › Signing) and a device build. The simulator run is the verification here.
