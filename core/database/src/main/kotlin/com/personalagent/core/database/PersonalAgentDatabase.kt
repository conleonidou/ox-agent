package com.personalagent.core.database

import android.content.Context
import androidx.room.*
import androidx.room.migration.Migration

@Database(
    entities =
        [
            ObservationEntity::class,
            MerchantEntity::class,
            MerchantAliasEntity::class,
            DerivedRecordEntity::class,
            MerchantEventEntity::class,
            MerchantRelationshipEntity::class,
            RelationshipFeaturesEntity::class,
            ProvenanceEdgeEntity::class,
            PendingRecomputationEntity::class,
            EgressAuditEntity::class,
            NegativeEventEntity::class,
            LeadConsentEntity::class,
        ],
    version = 3,
    exportSchema = true,
)
@TypeConverters(StorageConverters::class)
abstract class PersonalAgentDatabase : RoomDatabase() {
    abstract fun observations(): ObservationDao

    abstract fun merchants(): MerchantDao

    abstract fun events(): MerchantEventDao

    abstract fun relationships(): RelationshipDao

    abstract fun provenance(): ProvenanceDao

    abstract fun negatives(): NegativeEventDao

    abstract fun leadConsents(): LeadConsentDao

    abstract fun audit(): EgressAuditDao

    companion object {
        /** No destructive fallback: an unsupported upgrade must fail rather than erase memory. */
        fun open(context: Context, name: String = "personal-life-graph.db"): PersonalAgentDatabase =
            Room.databaseBuilder(
                    context.applicationContext,
                    PersonalAgentDatabase::class.java,
                    name,
                )
                .addMigrations(*DatabaseMigrations.ALL)
                .build()
    }
}

object DatabaseMigrations {
    val MIGRATION_1_2: Migration =
        object : Migration(1, 2) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS negative_events (id TEXT NOT NULL PRIMARY KEY, merchantId TEXT NOT NULL, expectedAt TEXT NOT NULL, evaluatedAt TEXT NOT NULL, expectedIntervalHours REAL NOT NULL, gapHours REAL NOT NULL, confidence REAL NOT NULL, severity TEXT NOT NULL, FOREIGN KEY(id) REFERENCES derived_records(id) ON UPDATE NO ACTION ON DELETE CASCADE)"
                )
                db.execSQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS index_negative_events_merchantId ON negative_events(merchantId)"
                )
            }
        }
    val MIGRATION_2_3: Migration =
        object : Migration(2, 3) {
            override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS lead_consents (id TEXT NOT NULL PRIMARY KEY, merchantId TEXT NOT NULL, recipientId TEXT NOT NULL, recipientName TEXT NOT NULL, purpose TEXT NOT NULL, ciphertext BLOB NOT NULL, payloadHash TEXT NOT NULL, consentedAt TEXT NOT NULL, revokedAt TEXT, sample INTEGER NOT NULL)"
                )
            }
        }
    val ALL: Array<Migration> = arrayOf(MIGRATION_1_2, MIGRATION_2_3)
}
