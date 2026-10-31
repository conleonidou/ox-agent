# RN-3 implementation report: on-device Life Graph storage with Room parity

Implemented on 31 October 2026 on `claude/rn-3-storage`, built on RN-2 (PR #12). It follows slice RN-3 of the [iOS plan](ios-architecture-plan.md). The Android app is unchanged apart from one new JVM test that exports a fixture.

## Implemented

- **Storage golden export.** `data/relationships/src/test/.../StorageGoldenExport.kt` runs a scripted log of 159 operations against Room (in-memory, Robolectric) and writes `mobile/test/golden/storage.json` (about 390 KB). For every step it records:
  - whether the step failed;
  - what it returned;
  - the full contents of every table, kept only when they changed.

  The schema is read from the live Room database. The log covers:
  - **Ingestion:** idempotent replay, ID conflicts, and re-ingesting a deleted ID.
  - **Events:** provenance, missing or deleted sources, an unknown merchant, and duplicate IDs.
  - **Recomputation:** pending, all and single merchant, up to dormant and back to returned.
  - **Relationships:** replacement under the same or a new ID, and derived-ID collisions.
  - **Deletion:** tombstones, invalidation across merchants, queueing and idempotency.
  - **Merchants:** alias addition and versioned confirmation.
  - **Conversation:** ordering, topic idempotency, evidence-backed deletion and notification tracking.
  - **Egress audit:** append-only records.
  - **Rollbacks:** SQL triggers that fail late writes, proving each transaction rolls back completely.
- **TypeScript storage** in `mobile/src/data`:
  - **`schema.ts`:** the Room v5 DDL, statement for statement.
    - An empty database is created atomically at version 5.
    - An unknown version, a modified schema or a foreign database is rejected, never adopted or rebuilt (no destructive fallback).
    - Foreign keys are required.
  - **`sql.ts`:** a four-method synchronous driver interface. `Sql.atomic` gives nested, savepoint-based transactions, like Room's `withTransaction`.
  - **`codec.ts`:**
    - Instants use Room's fixed-width encoding with nine fractional digits, so text order is time order.
    - Normalized payloads are JSON with sorted keys.
  - **`graph.ts`:** `GraphTransactions` and the DAO queries, using the same SQL as Kotlin.
  - **`repositories.ts`:**
    - observations, merchants, events and relationships;
    - habit recomputation, built on the RN-2 engines;
    - the intelligence snapshot;
    - the agent conversation;
    - `SqlEgressAuditLog` for `AuditedPrivacyGate`.
  - **`expo-sqlite.ts`:** the device driver (`expo-sqlite` ~58.0.15, the SDK-pinned version; no network code).
- **Model additions:** observations, signal sources and sensitivity in `core/model.ts`, and agent messages and drafts in `core/agent/message.ts`. Validators mirror the Kotlin constructors, so storage rejects what Kotlin can't even represent.

## Tests

- **`storage.golden.test.ts`:**
  - The schema (`sqlite_master` and column order) is identical to Room's.
  - All 159 operations reproduce the same failures, results and table contents, step by step.
  - It runs on Node's built-in SQLite (`test/node-sqlite.ts`), so foreign keys, cascades, `RESTRICT` and triggers are real, with no extra test dependency.
- **`storage.test.ts`,** ported from Kotlin's `SchemaContract` and repository tests:
  - reopening from a file keeps tombstones and the recomputation queue;
  - an unsupported version is rejected and leaves the data intact;
  - a modified or foreign schema is rejected;
  - schema creation is atomic;
  - orphan provenance is refused;
  - the audit is append-only;
  - nested transactions roll back correctly;
  - instant and payload codecs, including `__proto__` and numeric keys;
  - no raw text is stored;
  - the audited gate fails closed when the audit can't be written.
- **Mutation-tested.** 16 planted bugs were each caught, then reverted:
  - delete no longer invalidates, or no longer queues recomputation;
  - tie order of recent observations;
  - topic idempotency;
  - alias version bump, and re-confirming an unconfirmed alias;
  - relationship replacement keeping the old record;
  - the pending queue not being cleared;
  - the tombstone keeping the payload;
  - an ingest conflict ignoring the payload;
  - transactions not rolling back;
  - the intelligence snapshot mixing in pending events;
  - thread order;
  - re-notification overwriting `notifiedAt`;
  - instant precision;
  - recomputation without clearing old analysis.

  Three of them first survived and led to new fixture steps.
- **On device:** a temporary smoke check on the iPhone 18 Pro simulator used `expo-sqlite`. It created the graph, recomputed a routine, verified a nested rollback, deleted with propagation and reopened the file. It was not committed.

## Decisions and differences from Kotlin

- **Synchronous API.** `expo-sqlite`'s synchronous calls keep transactions simple and match Node's driver. The data set is small; RN-4 can move reads off the render path if needed.
- **Milliseconds.** The app works in epoch milliseconds. Stored instants keep Room's nine-digit format. A stored value with sub-millisecond digits is rejected rather than rounded.
- **Payload JSON** is compared by value, not byte for byte. Android's `org.json` escapes `/` as `\/`, and JavaScript doesn't. Nothing reads the raw string.
- **Scope moved to RN-3b** (recorded in the plan): iCloud-backup exclusion of the database file and the `ox-crypto` Swift module. Both need native code. Lead-consent ciphertext has no user until the campaign port. The `lead_consents` table is created now so the schema matches. RN-3b must land before RN-6 brings real purchases.
- **Not ported:**
  - `RoomPurchaseSink` (notification parsing to event) is Android-specific; RN-6 adds the Wallet equivalent.
  - Reactive `Flow`s become snapshot reads; RN-4 adds subscriptions where the UI needs them.

## Validation

- `cd mobile && npm run check`: typecheck, lint and Jest; all suites pass.
- `./gradlew :data:relationships:testDebugUnitTest :core:testing:test`: pass, including the fixture drift check.
- `python3 scripts/check_mobile.py`, `check_architecture.py` and `check_repository.py`: pass.
- **`spotlessCheck` could not run locally** (the known environmental ktfmt failure). The new Kotlin file was formatted with standalone ktfmt 0.58 `--kotlinlang-style`; CI is authoritative.
