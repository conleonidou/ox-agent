# PR-004 — Deterministic transaction parser

Recorded before implementation. RFC v0.4 section 43 defines NotificationEnvelope, suspend TransactionParser.parse, ParsedTransaction and Success/NotTransaction/Ambiguous results. Implement these in a new pure JVM `domain:transactions` module so Android callbacks remain deferred to PR-009 and parsing tests require no emulator. This adds a module to the bootstrap layout without changing its dependency rules.

Scope: explicit allow-list of three fictional bank packages; three documented purchase grammars; Unicode NFKC and whitespace normalization; exact integer minor-unit arithmetic; supported EUR/USD/GBP (two fractional digits); conservative descriptor cleanup. Unsupported/malformed or uncertain transaction-looking messages remain ambiguous. No model fallback, logging, network, notification listener or merchant resolution. Add occurredAt/sourcePackage to ParsedTransaction so the structured result retains the envelope timestamp/source; this is an additive contract extension. Never infer a transaction date from notification prose.

Return only reason codes, not input excerpts. Restrict parsing to bounded envelope fields. Refuse declined/pending/refund/transfer/non-purchase messages and multiple/conflicting amounts. Keep card suffix/terminal noise out of merchant descriptors. Source packages and supported grammars are fictional pilot fixtures, not claimed support for real banks.

Check in at least 50 positive and 30 negative/ambiguous golden JSON cases covering three banks and ten merchants, plus focused boundary tests and independent checks against both PR-003 fixture resources. Test exact amounts, confidence, timestamps/source, rejected inputs, idempotent output and raw-text omission. Golden expectations must be literal data independent of parser code. No changes to PR-003's authored-oracle replay behavior.

Run focused JVM tests, full host tests/lint/static checks and debug/release builds. No Android behavior changes; keep the existing app available in the emulator. PR-005 resolution remains deferred.
