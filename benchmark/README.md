# Synthetic observation replay

PR-003 implements the RFC's JVM replay boundary. It is not a release app dependency and does not request notification access. Both JSON resources under `src/main/resources/fixtures` contain authored fictional examples, never user notifications.

Run the deterministic demonstration without an emulator:

```sh
./gradlew :benchmark:replayDemo --rerun-tasks
```

It prints each of thirteen weekly checkpoints. Weeks 1–8 accumulate eight Coffee Lab observations; weeks 9–13 remain at eight, ending 35 days after the last purchase. This slice does not calculate or claim REGULAR/AT_RISK/LAPSED; the same fixture supports those later engine tests.

## Fixture contract, version 1

Each scenario defines `schema_version`, a stable `id`, inclusive `start_at`/`end_at`, strictly increasing `checkpoints`, and `transactions`. Each transaction has a unique scenario-local ID, UTC/offset ISO instant, fictional source package, title/text, and `expected` structured values: merchant descriptor, integer nonnegative minor-unit amount, three-uppercase-letter currency and finite confidence in [0,1]. The three allowed packages are com.example.bank.alpha/beta/gamma. Unknown fields, invalid types, duplicate event IDs, missing required values and out-of-range times fail before replay. Input order is normalized by instant then ID.

The loader reads the authored `expected` fields directly. It does not parse the text or assert that the text matches those fields; PR-004's golden parser tests must independently verify that mapping. Confidence 1.0 denotes fixture certainty, not measured parser accuracy. JSON source is retained as test material only; title/text never enter the observation candidate or Room payload.

`SyntheticFixtures.bundled("coffee-lab-weekly")` loads the main scenario. `fictional-banks` covers three banks and ten fictional merchant descriptors. These are not resolved canonical merchant entities. The full RFC golden counts will be added with their respective parser/resolver/habit/campaign slices.

`FixtureReplay(repository).replay(scenario, through)` writes only events at/before the inclusive cutoff. Use a fixed or mutable clock supplied to that repository; receivedAt comes from it. The demo uses `MutableClock` and `InMemoryLifeGraph`; the shared storage contract uses actual Room and database reopen. Production clock wiring is unchanged.

Observation IDs are `synthetic:<scenario-id>:<transaction-id>`. Returned IDs describe the selected prefix, not newly inserted row counts. Repeating a replay preserves existing rows/receivedAt. Changing values under an existing ID or replaying a deleted observation fails; update the scenario version for a genuinely new dataset. A replay has per-observation transaction boundaries; errors/cancellation propagate and may leave a committed prefix. Retry the same fixture to resume safely. Quiet time creates no fake observations; earlier cutoffs do not delete previously imported later events. For a fresh historical simulation use a fresh database/fake.

## Verification

```sh
./gradlew :benchmark:test :data:observations:testDebugUnitTest
./gradlew :data:observations:connectedDebugAndroidTest
```

kotlinx.serialization JSON 1.9.0 is pinned to match the existing Kotlin 2.2 toolchain ([upstream release](https://github.com/Kotlin/kotlinx.serialization/releases/tag/v1.9.0)); only its tree API is used, with no serialization compiler plugin.
