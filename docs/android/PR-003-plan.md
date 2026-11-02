# PR-003 — Synthetic observation pipeline

## Scope and assumptions, recorded before implementation

Use the existing JVM `benchmark` module for reusable, local fixture loading/replay (RFC sections 25, 33, 53). No new Android permissions, UI, parser, resolver or inferred relationships. The application remains the PR-002 shell.

Ship versioned JSON scenarios with fictional notification title/text and explicitly authored structured transaction fields. PR-003 consumes the structured fields; PR-004 will test extraction from notification text independently. Raw fixture text is never passed to the observation repository. Persist source SYNTHETIC and retain the fictional bank package for future parser coverage. Stable scenario/event IDs support safe retry through PR-002's idempotent repository contract; tombstones/conflicts still fail.

Coffee Lab has eight Friday purchases followed by five silent weeks. Evaluation checkpoints advance time without inventing missing transactions. Cutoff-based replay ingests only events at/before that time in timestamp/ID order. Caller supplies the replay clock to the repository; fixture timestamps never depend on wall time. Per-observation writes are atomic; a storage failure may leave a committed prefix, and retry is idempotent, not a whole-scenario transaction.

The RFC's three fictional banks and ten merchants are covered in a second scenario. Full parser/resolver/habit/campaign golden dataset counts belong to their assigned later slices. No relationship state expectation is asserted before its engine exists.

## Implementation and validation

1. Add kotlinx-serialization-json 1.9.0 (compatible with this Kotlin 2.2 toolchain), tree API only, to benchmark. Strict schema/field/type validation, finite confidence, integer money and timestamps; reject duplicate IDs and invalid chronology before writes.
2. Add checked-in JSON, loader, replay API, documentation and a repeatable JVM demo task.
3. JVM tests for deterministic cutoffs/order, quiet weeks, duplicates, malformed fixtures, storage failure/retry and tombstones. Exercise the same fixture through Room on host/device and across database reopen.
4. Run host tests/build/lint/static checks and the relevant connected storage suite. Reinstall/launch the debug APK after device tests so it remains available in the emulator.
