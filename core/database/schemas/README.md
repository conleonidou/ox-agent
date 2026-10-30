# Schema history and migration policy

Version 1 is the first on-disk schema. The Room plugin exports JSON for version control. Do not hand-edit JSON or overwrite a released schema. There is no version-zero migration.

Every future change requires incrementing the database version, an explicit migration (or reviewed auto-migration), registering it in DatabaseMigrations, and preservation tests using MigrationTestHelper across every supported path. Never add destructive migration fallback. CI must reject unexpected changes to existing schema exports.

Version 2 adds negative_events with a cascading derived-record reference and a unique merchant index. DatabaseMigrations.MIGRATION_1_2 creates only the new table/index. SchemaContract creates the exported v1 database, inserts a merchant, runs and validates the 1→3 migration, opens the production builder and verifies retention across reopen. It also rejects unsupported v4 without deleting data. Schema JSON exports are retained.

Version 3 adds lead_consents with authenticated ciphertext, reviewed payload hash, recipient/purpose metadata and consent/withdrawal timestamps. Explicit 2→3 and 1→3 migration tests preserve existing merchants. Consent receipts intentionally have no merchant foreign key: they describe a historical local authorization, not a derived purchase fact. Withdrawal and replacement clear ciphertext; metadata remains as a receipt. LOCAL_PREVIEW_ONLY_V1 receipts cannot authorize network delivery.

Version 4 adds agent_messages. Merchant-bound agent messages are AGENT_MESSAGE derived records: their derivedId cascades from derived_records, and provenance edges point to supporting observations, so observation or merchant deletion removes them while clearAnalysis (recomputation) does not. A unique topic index keeps proactive messages idempotent. MIGRATION_3_4 creates only the new table and indices; SchemaContract validates 1→4, 2→4 and 3→4 (retaining merchants and consent receipts) and rejects unsupported v5 without data loss.

Version 5 adds agent_messages.smsSentAt (when a message was texted to the user's own number) and sms_consents receipts. The phone number is authenticated ciphertext bound to the receipt ID; opting out clears it and keeps the receipt. MIGRATION_4_5 adds only the nullable column, the table and its index. SchemaContract validates every path to v5, keeps existing conversation rows across 4→5, and rejects unsupported v6.
