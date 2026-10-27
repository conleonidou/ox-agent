# PR-002 storage plan and decisions

Scope: implement local Life Graph persistence, domain contracts, mappings, repositories, schema export, migration strategy and database tests. The user's PR sequence governs; fixture ingestion, parser, intelligence, model routing and real notifications remain deferred.

## Decisions recorded before implementation

- RFC v0.4 sections 38–41 govern identifiers, entities and contracts. Section 39's nullable ciphertext column takes precedence over section 6's separate payload table. Raw payloads are not accepted by the repository API in this slice; the reserved column stays null. Encryption must be implemented before any raw payload writes are enabled.
- Structural deviation: to honor the user's explicit separation of relationship features from inferred state, counts/cadence/regularity are stored in relationship_features, with a one-to-one foreign key to relationships. Repositories assemble the complete immutable relationship. First/last seen, confidence, historical type and current state remain in relationships.
- Add merchant_aliases, derived_records and pending_recomputations. The derived registry supplies foreign keys for polymorphic provenance and a collision-free local UUID for each relationship. All current provenance edges point directly to active source observations (flattened lineage), with typed derived kinds. Event and relationship writes require nonempty provenance.
- Observation IDs and other entity IDs are opaque locally generated UUIDv4 strings by default. Caller-supplied observation IDs serve as retry/deduplication keys. An identical retry returns the existing ID; changed content with the same ID is rejected. Source-package/content deduplication belongs to PR-003/004 adapters, not this storage API.
- Store Instant as a fixed-width UTC representation with nine fractional digits, preserving nanoseconds and chronological SQL ordering within years 0001–9999. Validate the supported range rather than silently truncating.
- On deletion, scrub normalized payload, source package/type, original timestamps and reserved ciphertext, retain only the source ID and deletion time as a tombstone, invalidate ALL directly dependent events/relationships/features, and persist affected merchants in a recomputation queue in one transaction. Do not pretend to recompute before the engine exists. Further derived writes reject deleted sources. A tombstone prevents accidental replay resurrection.
- data:observations, data:merchants and data:relationships become Android library packaging modules to consume the Room AAR. Their implementation code uses a domain-neutral storage transaction facade; domain modules remain pure JVM and own repository interfaces. Framework imports remain in core:database and app composition.
- Schema starts at version 1: no invented 0→1 upgrade and no destructive fallback. Commit exported v1 JSON, test opening a database constructed from that export, persistence on reopen, schema validation and rejection of unsupported versions. Future versions require explicit migrations and preservation tests.

## Testing analysis and plan

Existing stack: Hilt application, JUnit4, Robolectric API 35, Compose behavior tests, AndroidJUnitRunner; no mocks or screenshot framework. This change has no UI, so preserve that stack and add real in-memory Room tests rather than mocking DAOs. Repository and schema contracts run on host SQLite and device SQLite using shared test suites. Hilt bindings compile in the application; storage contracts construct fresh databases directly. JaCoCo is added to modules with new host tests. No Hilt test replacements are needed: database contracts use explicit fresh database constructors.

Test duplicate/conflicting writes, ordering and exact Instant round trips, foreign keys, alias conflicts, observable Flow updates, provenance requirements, atomic rollback, deletion invalidation/scrubbing, restart persistence, schema export compatibility, and fail-closed upgrades. Use tiny test records only; no PR-003 fixture loader or real personal data.

Implementation order: domain contracts → entities/DAOs/transaction facade → repository mappings and DI → shared host/instrumentation contracts → exported schema and migration tests → build, lint, tests, and report.
