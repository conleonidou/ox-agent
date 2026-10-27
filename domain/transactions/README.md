# Deterministic transaction parser

PR-004 implements RFC v0.4 section 43 in a pure JVM module. `TransactionParser.parse(NotificationEnvelope)` returns Success, NotTransaction or Ambiguous. It performs no I/O and retains no state. Reason strings are fixed codes; they never echo notification contents.

Supported fictional sources: `com.example.bank.alpha`, `.beta`, `.gamma`. All three accept the shared PR-003 fixture format `EUR 4.20 at COFFEE LAB NIC using card *1234`. Beta also accepts `Paid EUR 4.20 to COFFEE LAB NIC; card ending 1234`; gamma also accepts `Card purchase: COFFEE LAB NIC | EUR 4.20 | card ****1234`. Titles must be Card purchase, Payment completed or Purchase completed, ignoring case. These are explicit fixture grammars, not support claims for real financial institutions.

NFKC and collapsed whitespace handle full-width characters and nonbreaking spaces. Amounts accept integer units, exactly two decimals separated by dot/comma, or consistent grouped forms such as 1,234.56 and 1.234,56. Conversion uses exact decimal arithmetic and rejects overflow instead of rounding. EUR, USD and GBP are the only supported currencies; currency symbols, three-decimal currencies and ambiguous separator patterns remain ambiguous.

Purchase classification excludes declined, pending, refunds, transfers, withdrawals and other non-purchase states. Unknown transaction-looking formats return Ambiguous. Merchant cleanup removes the grammar's card suffix, optional PAYPAL/SQ prefix and trailing TERM#/TERMINAL# identifier. It preserves merchant spelling, branch and Unicode identity for PR-005; it does not resolve canonical merchants. Additional money in subtext and suspicious descriptor contents are rejected conservatively.

Success includes the envelope's timestamp and source package as an additive extension to the RFC result. Confidence 0.98 is a fixed exact-rule confidence, not a measured real-bank accuracy claim. Raw notification fields and card suffixes are not returned. Parser output is not automatically written to Room; source integration, content-hash deduplication and listener permissions belong to PR-009. The PR-003 loader continues using explicit fixture oracles; this module independently checks those oracles against their notification text.

The golden JSON has 50 positive and 30 negative/ambiguous cases across three fictional banks and ten merchants. Tests also cover both replay resources, Unicode cleanup, source spoofing, amount boundaries, bounded input and contradictory context. No real user data is included.

```sh
./gradlew :domain:transactions:test
```

No LLM or fallback inference is used. Unsupported input remains unresolved.
