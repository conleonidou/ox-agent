import { Sql, type SqlDriver } from './sql';

/**
 * The Life Graph schema, statement for statement identical to the Kotlin reference's Room schema
 * version 5 (core/database/schemas/.../5.json), so the two stores stay interchangeable for parity
 * testing and the Room migration history carries over. Columns hold instants as fixed-width ISO-8601
 * text with nine fractional digits, which sorts chronologically.
 */
export const SCHEMA_VERSION = 5;

export const SCHEMA: readonly string[] = [
  "CREATE TABLE `observations` (`id` TEXT NOT NULL, `sourceType` TEXT NOT NULL, `occurredAt` TEXT NOT NULL, `receivedAt` TEXT NOT NULL, `sourcePackage` TEXT, `rawTextCiphertext` BLOB, `normalizedPayloadJson` TEXT NOT NULL, `confidence` REAL NOT NULL, `sensitivity` TEXT NOT NULL, `deletedAt` TEXT, PRIMARY KEY(`id`))",
  "CREATE TABLE `merchants` (`id` TEXT NOT NULL, `displayName` TEXT NOT NULL, `normalizedName` TEXT NOT NULL, `category` TEXT, `externalRef` TEXT, `resolutionConfidence` REAL NOT NULL, `userConfirmed` INTEGER NOT NULL, PRIMARY KEY(`id`))",
  "CREATE TABLE `merchant_aliases` (`normalizedAlias` TEXT NOT NULL, `merchantId` TEXT NOT NULL, `version` INTEGER NOT NULL, `userConfirmed` INTEGER NOT NULL, PRIMARY KEY(`normalizedAlias`), FOREIGN KEY(`merchantId`) REFERENCES `merchants`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `derived_records` (`id` TEXT NOT NULL, `kind` TEXT NOT NULL, `merchantId` TEXT NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`merchantId`) REFERENCES `merchants`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `merchant_events` (`id` TEXT NOT NULL, `merchantId` TEXT NOT NULL, `occurredAt` TEXT NOT NULL, `eventType` TEXT NOT NULL, `amountMinor` INTEGER, `currency` TEXT, `confidence` REAL NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`id`) REFERENCES `derived_records`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE , FOREIGN KEY(`merchantId`) REFERENCES `merchants`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `relationships` (`merchantId` TEXT NOT NULL, `id` TEXT NOT NULL, `firstSeenAt` TEXT NOT NULL, `lastSeenAt` TEXT NOT NULL, `relationshipType` TEXT NOT NULL, `relationshipState` TEXT NOT NULL, `confidence` REAL NOT NULL, `updatedAt` TEXT NOT NULL, PRIMARY KEY(`merchantId`), FOREIGN KEY(`id`) REFERENCES `derived_records`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE , FOREIGN KEY(`merchantId`) REFERENCES `merchants`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `relationship_features` (`merchantId` TEXT NOT NULL, `eventCount30d` INTEGER NOT NULL, `eventCount90d` INTEGER NOT NULL, `eventCount365d` INTEGER NOT NULL, `medianIntervalHours` REAL, `intervalMadHours` REAL, `dominantDayOfWeek` INTEGER, `regularityScore` REAL NOT NULL, PRIMARY KEY(`merchantId`), FOREIGN KEY(`merchantId`) REFERENCES `relationships`(`merchantId`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `provenance_edges` (`derivedId` TEXT NOT NULL, `sourceId` TEXT NOT NULL, `sourceKind` TEXT NOT NULL, PRIMARY KEY(`derivedId`, `sourceId`), FOREIGN KEY(`derivedId`) REFERENCES `derived_records`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE , FOREIGN KEY(`sourceId`) REFERENCES `observations`(`id`) ON UPDATE NO ACTION ON DELETE RESTRICT )",
  "CREATE TABLE `pending_recomputations` (`merchantId` TEXT NOT NULL, `requestedAt` TEXT NOT NULL, PRIMARY KEY(`merchantId`), FOREIGN KEY(`merchantId`) REFERENCES `merchants`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `egress_audit` (`id` TEXT NOT NULL, `occurredAt` TEXT NOT NULL, `purpose` TEXT NOT NULL, `destinationClass` TEXT NOT NULL, `payloadClass` TEXT NOT NULL, `decision` TEXT NOT NULL, `reasonCode` TEXT NOT NULL, `campaignId` TEXT, PRIMARY KEY(`id`))",
  "CREATE TABLE `negative_events` (`id` TEXT NOT NULL, `merchantId` TEXT NOT NULL, `expectedAt` TEXT NOT NULL, `evaluatedAt` TEXT NOT NULL, `expectedIntervalHours` REAL NOT NULL, `gapHours` REAL NOT NULL, `confidence` REAL NOT NULL, `severity` TEXT NOT NULL, PRIMARY KEY(`id`), FOREIGN KEY(`id`) REFERENCES `derived_records`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE TABLE `lead_consents` (`id` TEXT NOT NULL, `merchantId` TEXT NOT NULL, `recipientId` TEXT NOT NULL, `recipientName` TEXT NOT NULL, `purpose` TEXT NOT NULL, `ciphertext` BLOB NOT NULL, `payloadHash` TEXT NOT NULL, `consentedAt` TEXT NOT NULL, `revokedAt` TEXT, `sample` INTEGER NOT NULL, PRIMARY KEY(`id`))",
  "CREATE TABLE `agent_messages` (`id` TEXT NOT NULL, `derivedId` TEXT, `role` TEXT NOT NULL, `kind` TEXT NOT NULL, `text` TEXT NOT NULL, `merchantId` TEXT, `topic` TEXT, `modelPhrased` INTEGER NOT NULL, `createdAt` TEXT NOT NULL, `notifiedAt` TEXT, PRIMARY KEY(`id`), FOREIGN KEY(`derivedId`) REFERENCES `derived_records`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
  "CREATE INDEX `index_agent_messages_createdAt` ON `agent_messages` (`createdAt`)",
  "CREATE INDEX `index_agent_messages_derivedId` ON `agent_messages` (`derivedId`)",
  "CREATE UNIQUE INDEX `index_agent_messages_topic` ON `agent_messages` (`topic`)",
  "CREATE INDEX `index_derived_records_merchantId` ON `derived_records` (`merchantId`)",
  "CREATE INDEX `index_egress_audit_occurredAt` ON `egress_audit` (`occurredAt`)",
  "CREATE INDEX `index_merchant_aliases_merchantId` ON `merchant_aliases` (`merchantId`)",
  "CREATE INDEX `index_merchant_events_merchantId` ON `merchant_events` (`merchantId`)",
  "CREATE INDEX `index_merchant_events_occurredAt` ON `merchant_events` (`occurredAt`)",
  "CREATE INDEX `index_merchants_normalizedName` ON `merchants` (`normalizedName`)",
  "CREATE UNIQUE INDEX `index_negative_events_merchantId` ON `negative_events` (`merchantId`)",
  "CREATE INDEX `index_observations_occurredAt` ON `observations` (`occurredAt`)",
  "CREATE INDEX `index_observations_sourceType` ON `observations` (`sourceType`)",
  "CREATE INDEX `index_provenance_edges_sourceId` ON `provenance_edges` (`sourceId`)",
  "CREATE UNIQUE INDEX `index_relationships_id` ON `relationships` (`id`)",
  "CREATE INDEX `index_relationships_lastSeenAt` ON `relationships` (`lastSeenAt`)",
];

export class SchemaError extends Error {}

/**
 * Opens the Life Graph on `driver`. An empty database is created at SCHEMA_VERSION. Anything else
 * must already be exactly this schema: an unknown version or a modified schema is rejected rather
 * than adopted or rebuilt, so personal memory is never silently erased (no destructive fallback).
 */
export function openLifeGraph(driver: SqlDriver): Sql {
  const sql = new Sql(driver);
  driver.exec('PRAGMA foreign_keys = ON');
  if (sql.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys !== 1) {
    throw new SchemaError('Foreign keys are unavailable');
  }
  const version = sql.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  const objects = sql.all<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  if (version === 0 && objects.length === 0) {
    sql.atomic(() => {
      SCHEMA.forEach((statement) => driver.exec(statement));
      driver.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
    return sql;
  }
  if (version !== SCHEMA_VERSION) throw new SchemaError(`Unsupported schema version ${version}`);
  const actual = objects.map((o) => o.sql).sort();
  const expected = [...SCHEMA].sort();
  if (actual.length !== expected.length || actual.some((s, i) => s !== expected[i])) {
    throw new SchemaError('Schema does not match version ' + SCHEMA_VERSION);
  }
  return sql;
}
