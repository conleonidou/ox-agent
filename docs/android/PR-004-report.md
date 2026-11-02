# PR-004 — Deterministic transaction parser

## Delivered

- New pure JVM `domain:transactions` module with the RFC NotificationEnvelope, TransactionParser, ParsedTransaction and ParseResult contracts, plus deterministic fictional-bank purchase grammars.
- Source allow-listing, NFKC/whitespace normalization, exact two-decimal money handling, range validation, descriptor cleanup and reason-coded rejection/ambiguity. Successful results carry merchant candidate, amount, currency, purchase kind, confidence, original timestamp and source package.
- Checked-in `domain/transactions/src/test/resources/transaction-golden.json`: 50 positive and 30 negative/ambiguous notification examples across three fictional banks and ten merchants.
- Six JVM test methods covering the 80-case golden set, all 18 PR-003 fixture transactions, unsupported sources, Unicode/processor/terminal cleanup, exact money boundaries and malformed/conflicting context. Dataset expectations are independent of the implementation.
- Updated settings and README; added module documentation and pre-implementation plan. No application/database/schema/permission changes.

## Assumptions and limits

The new module keeps Android platform callbacks out of deterministic parsing. Timestamp and sourcePackage are additive fields beyond the RFC's example ParsedTransaction shape. EUR/USD/GBP are explicitly supported two-decimal currencies; unknown currencies/formats remain ambiguous. Three fictional packages and exact grammars establish testable behavior, not real-bank coverage. Fixed rule confidence 0.98 is not a measured production accuracy claim.

No model fallback, raw-text logging, network, automatic persistence, merchant resolution or NotificationListenerService. Parsed results omit notification text and card suffixes. PR-003 retains its authored-oracle replay behavior; these parser tests now independently verify its text-to-fields mapping. PR-005 will add canonical merchant resolution.

## Validation

Passed `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease`.

- 70 host test executions across the project, zero failures/errors/skips (includes Android debug/release variants and six parser test methods). Existing unchanged tasks were reused by Gradle where appropriate.
- Parser golden loop verified all 50 positives and 30 negative/ambiguous cases; independent replay-fixture loop verified all 18 existing transactions. Additional boundary tests also passed.
- Formatting, architecture/privacy checks and lint passed. Debug and unsigned release APK build targets succeeded.
- Initial focused run exposed an overbroad test assertion: searching for the card suffix digits `1234` also matched legitimate amounts such as 123456 minor units. Corrected it to check the actual `*1234` card marker and `using card` phrase. Parser expectations were preserved.
- No new device test: this slice is pure JVM and does not change Android behavior. PR-003's emulator persistence test remains the latest device check.

Logs: `/tmp/pr004-focused.log`, `/tmp/pr004-full.log`. Parser report: `domain/transactions/build/reports/tests/test/index.html`.

This is a completed local slice; no Git remote is configured and no pull request was published.
