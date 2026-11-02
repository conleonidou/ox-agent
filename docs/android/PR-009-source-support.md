# Cyprus notification source readiness

Requested initial sources: Eurobank, Alpha Bank, Revolut and Bank of Cyprus (Cyprus).

All four live parsers remain disabled. We need representative redacted notification titles/bodies, including language and purchase/refund/decline/pending examples, before implementing and validating exact grammars. Do not substitute fictional bank grammars or infer a transaction from a generic notification. Signing identity policy must also be reviewed before live enablement.

The research references below identify candidate apps, not validated notification formats or signing identities:

| Source | Candidate package | Reference | Readiness |
| --- | --- | --- | --- |
| Eurobank Cyprus | com.HellenicMobileBank | https://play.google.com/store/apps/details?id=com.HellenicMobileBank | Format and signing validation pending |
| Alpha Bank Cyprus / Alpha 360 Mobile | Not yet verified | https://www.alphabank.com.cy/en/individuals/alpha-e-banking/alpha-360-mobile | Package, format and signing validation pending |
| Revolut | com.revolut.revolut | https://play.google.com/store/apps/details?id=com.revolut.revolut | Format and signing validation pending |
| Bank of Cyprus | cy.com.netinfo.netteller.boc | https://play.google.com/store/apps/details?id=cy.com.netinfo.netteller.boc | Format and signing validation pending |

Debug builds allow only the three existing fictional test-bank packages. Release builds currently allow no source packages. Notification access is optional and must be granted through Android settings by the user. Granting access does not enable these real banks.

The listener uses a 64-item in-memory queue. Overflow, process death or access revocation can drop unprocessed notifications. Reconnection replays currently active notifications with deterministic deduplication; notifications already dismissed cannot be recovered. This prototype is not a complete banking transaction ledger.
