package com.personalagent.core.database

import android.content.Context
import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

abstract class SchemaContract {
    @get:Rule
    val migration =
        MigrationTestHelper(
            InstrumentationRegistry.getInstrumentation(),
            PersonalAgentDatabase::class.java,
        )
    private val context: Context
        get() = ApplicationProvider.getApplicationContext()

    @Test
    fun exportedVersionOneOpensAndRetainsRecords(): Unit = runBlocking {
        val name = "exported-schema-test"
        context.deleteDatabase(name)
        migration.createDatabase(name, 1).apply {
            execSQL(
                "INSERT INTO merchants (id, displayName, normalizedName, category, externalRef, resolutionConfidence, userConfirmed) VALUES ('m', 'Test cafe', 'TEST CAFE', NULL, NULL, 0.9, 0)"
            )
            close()
        }
        migration.runMigrationsAndValidate(name, 5, true, *DatabaseMigrations.ALL).close()
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            assertEquals("Test cafe", db.merchants().find("m")?.displayName)
            db.merchants()
                .upsert(MerchantEntity("m", "Retained", "TEST CAFE", null, null, 0.9, false))
        }
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            assertEquals("Retained", db.merchants().find("m")?.displayName)
        }
        context.deleteDatabase(name)
    }

    @Test
    fun exportedVersionTwoMigratesToCurrent(): Unit = runBlocking {
        val name = "version-two-migration"
        context.deleteDatabase(name)
        migration.createDatabase(name, 2).apply {
            execSQL(
                "INSERT INTO merchants (id, displayName, normalizedName, category, externalRef, resolutionConfidence, userConfirmed) VALUES ('m', 'Retained', 'RETAINED', NULL, NULL, 1, 0)"
            )
            close()
        }
        migration.runMigrationsAndValidate(name, 5, true, *DatabaseMigrations.ALL).close()
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            assertEquals("Retained", db.merchants().find("m")?.displayName)
            assertTrue(db.leadConsents().observe().first().isEmpty())
        }
        context.deleteDatabase(name)
    }

    @Test
    fun exportedVersionThreeMigratesToCurrentAndKeepsConsents(): Unit = runBlocking {
        val name = "version-three-migration"
        context.deleteDatabase(name)
        migration.createDatabase(name, 3).apply {
            execSQL(
                "INSERT INTO merchants (id, displayName, normalizedName, category, externalRef, resolutionConfidence, userConfirmed) VALUES ('m', 'Retained', 'RETAINED', NULL, NULL, 1, 0)"
            )
            execSQL(
                "INSERT INTO lead_consents (id, merchantId, recipientId, recipientName, purpose, ciphertext, payloadHash, consentedAt, revokedAt, sample) VALUES ('c', 'm', 'r', 'R', 'P', X'', 'h', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 1)"
            )
            close()
        }
        migration.runMigrationsAndValidate(name, 5, true, *DatabaseMigrations.ALL).close()
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            assertEquals("Retained", db.merchants().find("m")?.displayName)
            assertNotNull(db.leadConsents().find("c"))
            assertTrue(db.agentMessages().observe().first().isEmpty())
        }
        context.deleteDatabase(name)
    }

    @Test
    fun exportedVersionFourMigratesToFiveAndKeepsConversation(): Unit = runBlocking {
        val name = "version-four-migration"
        context.deleteDatabase(name)
        migration.createDatabase(name, 4).apply {
            execSQL(
                "INSERT INTO agent_messages (id, derivedId, role, kind, text, merchantId, topic, modelPhrased, createdAt) VALUES ('q', NULL, 'USER', 'QUESTION', 'Hello?', NULL, NULL, 0, '2026-01-01T00:00:00Z')"
            )
            close()
        }
        migration.runMigrationsAndValidate(name, 5, true, *DatabaseMigrations.ALL).close()
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            val kept = db.agentMessages().find("q")
            assertEquals("Hello?", kept?.text)
            assertNull(kept?.smsSentAt)
            assertNull(db.smsConsents().active())
        }
        context.deleteDatabase(name)
    }

    @Test
    fun unsupportedVersionFailsWithoutDestructiveFallback(): Unit = runBlocking {
        val name = "unknown-version-test"
        context.deleteDatabase(name)
        migration.createDatabase(name, 1).apply {
            execSQL(
                "INSERT INTO merchants (id, displayName, normalizedName, category, externalRef, resolutionConfidence, userConfirmed) VALUES ('m', 'Preserve', 'PRESERVE', NULL, NULL, 1, 0)"
            )
            version = 6
            close()
        }
        var rejected = false
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            try {
                db.merchants().find("m")
            } catch (_: IllegalStateException) {
                rejected = true
            }
        }
        assertTrue("Opening unsupported schema must fail", rejected)
        context.openOrCreateDatabase(name, 0, null).use { raw ->
            raw.rawQuery("SELECT displayName FROM merchants WHERE id = 'm'", null).use { cursor ->
                assertTrue(cursor.moveToFirst())
                assertEquals("Preserve", cursor.getString(0))
            }
        }
        context.deleteDatabase(name)
    }

    @Test
    fun foreignKeysAreEnabledAndAuditIsAppendOnly() = runBlocking {
        Room.inMemoryDatabaseBuilder(context, PersonalAgentDatabase::class.java)
            .build()
            .useDatabase { db ->
                val row =
                    EgressAuditEntity(
                        "a",
                        Instant.parse("2026-01-01T00:00:00Z"),
                        "TEST",
                        "NONE",
                        "PERSONAL",
                        "DENY",
                        "DEFAULT_DENY",
                        null,
                    )
                db.audit().insert(row)
                assertEquals(listOf(row), db.audit().recent(10).first())
                var rejected = false
                try {
                    db.audit().insert(row.copy(decision = "ALLOW"))
                } catch (_: Exception) {
                    rejected = true
                }
                assertTrue(rejected)
                db.openHelper.readableDatabase.query("PRAGMA foreign_keys").use { cursor ->
                    assertTrue(cursor.moveToFirst())
                    assertEquals(1, cursor.getInt(0))
                }
                var orphanRejected = false
                try {
                    db.provenance().insertEdges(listOf(ProvenanceEdgeEntity("missing", "missing")))
                } catch (_: Exception) {
                    orphanRejected = true
                }
                assertTrue(orphanRejected)
            }
    }

    @Test
    fun instantEncodingPreservesPrecisionAndSortOrder() {
        val converter = StorageConverters()
        val values =
            listOf(
                    "1900-01-01T00:00:00Z",
                    "2026-01-01T00:00:00Z",
                    "2026-01-01T00:00:00.000000001Z",
                    "2026-01-01T00:00:01Z",
                )
                .map(Instant::parse)
        val encoded = values.map { converter.encodeInstant(it)!! }
        assertEquals(encoded, encoded.sorted())
        assertEquals(values, encoded.map { converter.decodeInstant(it) })
        assertNull(converter.encodeInstant(null))
        assertNull(converter.decodeInstant(null))
    }

    @Test
    fun tombstoneAndPendingRecomputationSurviveReopen(): Unit = runBlocking {
        val name = "deletion-persistence-test"
        context.deleteDatabase(name)
        val now = Instant.parse("2026-10-16T09:00:00Z")
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            db.merchants().upsert(MerchantEntity("m", "Test", "TEST", null, null, 1.0, false))
            val transactions = GraphTransactions(db)
            assertTrue(
                transactions.ingest(
                    ObservationEntity(
                        "o",
                        "SYNTHETIC",
                        now.minusSeconds(100),
                        now,
                        "fictional.bank",
                        normalizedPayloadJson = "{}",
                        confidence = 1.0,
                        sensitivity = "PERSONAL",
                    )
                )
            )
            transactions.recordEvent(
                MerchantEventEntity("e", "m", now, "PURCHASE_AT_MERCHANT", null, null, 1.0),
                setOf("o"),
            )
            transactions.deleteObservation("o", now)
        }
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            assertEquals(now, db.observations().find("o")?.deletedAt)
            assertEquals(listOf(PendingRecomputationEntity("m", now)), db.provenance().pending())
            assertTrue(db.events().eventsForMerchantSince("m", now).isEmpty())
            assertFalse(
                GraphTransactions(db)
                    .ingest(
                        ObservationEntity(
                            "o",
                            "SYNTHETIC",
                            now,
                            now,
                            null,
                            normalizedPayloadJson = "{}",
                            confidence = 1.0,
                            sensitivity = "PERSONAL",
                        )
                    )
            )
        }
        context.deleteDatabase(name)
    }

    @Test
    fun incompatibleSchemaIsRejectedInsteadOfSilentlyAdopted(): Unit = runBlocking {
        val name = "schema-mismatch-test"
        context.deleteDatabase(name)
        migration.createDatabase(name, 1).apply {
            execSQL("ALTER TABLE merchants ADD COLUMN unexpected TEXT")
            execSQL("DROP TABLE room_master_table")
            close()
        }
        var rejected = false
        PersonalAgentDatabase.open(context, name).useDatabase { db ->
            try {
                db.merchants().find("m")
            } catch (_: IllegalStateException) {
                rejected = true
            }
        }
        assertTrue(rejected)
        context.deleteDatabase(name)
    }
}

private inline fun <T> PersonalAgentDatabase.useDatabase(block: (PersonalAgentDatabase) -> T): T =
    try {
        block(this)
    } finally {
        close()
    }
