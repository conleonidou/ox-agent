# Merchant resolution (PR-005)

`DeterministicMerchantResolver` reads an atomic MerchantRepository snapshot. Resolving does not write, seed the database, access location, call a model or use a network. `FictionalMerchantCatalog.load()` returns ten fictional merchants and thirty aliases from the bundled JSON; import it only into a deliberately selected fresh synthetic store. It never overwrites stored user corrections automatically.

Normalization uses NFKC, Locale.ROOT uppercase, PAYPAL/SQ prefix removal, explicit trailing TERM#/TERMINAL#/STORE# removal and punctuation/whitespace collapse. Ordinary digits and branch names remain significant. Input is bounded to 512 UTF-16 characters. Lexical scoring uses normalized Levenshtein similarity against the canonical normalized name and stored aliases. Aliases must already be normalized by this normalizer; the explicit correction method enforces that contract.

The RFC section 44 score is preserved:

`0.45 lexical + 0.25 alias + 0.10 category + 0.15 location + 0.05 history`

Exact alias evidence is binary. Category is a nonempty exact normalized match. Optional location/history are caller-provided per-merchant values in [0,1], not inferred here; missing evidence contributes zero. They must come from actual corroborating evidence in a future integration. The synthetic golden dataset supplies category explicitly, not by pretending the parser knows it.

- >= 0.80: resolved, unless a competing candidate is too close.
- >= 0.60 and < 0.80: tentative.
- < 0.60: unresolved.
- Equal scores, or a lead smaller than the configurable default 0.05 margin above the tentative threshold: ambiguous.

Only RESOLVED exposes a selected canonical merchant. All statuses expose ranked candidate feature contributions, score, normalized descriptor and a fixed reason code. Stable ID ordering makes ties reproducible without choosing a winner. Missing evidence is never renormalized away. An exact unconfirmed alias alone scores 0.70 and remains tentative. Under these weights a fuzzy-only match cannot auto-resolve; this intentionally follows section 44 rather than section 9's earlier illustrative scoring.

`confirm(descriptor, merchantId)` is an explicit user-correction operation, never called by resolve. It atomically marks the selected merchant userConfirmed and creates/reassigns a confirmed local alias. Version increments on changes; identical confirmation is idempotent. Subsequent identical normalized descriptors resolve with USER_CONFIRMED_ALIAS and confidence 1.0 (explicit choice), while retaining the actual heuristic candidate scores. Ordinary addAlias still rejects ownership conflicts. Confirmation does not reassign historical events or recompute relationships; those workflows need the later ingestion/engine/UI slices. The previous merchant's userConfirmed flag records its prior confirmation and is not a global alias-ownership flag.

The checked-in golden dataset contains 100 labeled cases: 90 in-catalog descriptors (including ten typos) and ten deliberately unknown descriptors. On this synthetic set: top-1 90/90, automatic precision 80/80, unresolved 20/100. Ten additional correction scenarios all resolve to the chosen merchant afterward. These metrics verify deterministic fixture behavior and are not representative pilot accuracy measurements.

```sh
./gradlew :domain:merchantresolver:test :data:merchants:testDebugUnitTest
./gradlew :data:merchants:connectedDebugAndroidTest
```

The shared Room contract verifies reopen persistence, reassignment, versioning, invalid-target rejection, and rollback of the merchant flag when the alias write fails. No schema change or migration is needed.
