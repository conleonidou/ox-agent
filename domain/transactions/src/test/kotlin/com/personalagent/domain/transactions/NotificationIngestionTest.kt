package com.personalagent.domain.transactions

import java.time.Instant
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

class NotificationIngestionTest {
    private val envelope =
        NotificationEnvelope(
            "com.example.bank.alpha",
            Instant.parse("2026-01-01T12:00:00Z"),
            "Card purchase",
            "EUR 4.20 at Coffee Lab using card *1234",
            null,
            null,
        )

    @Test
    fun unsupportedPackagesNeverReachParserOrSink() = runTest {
        val pipeline =
            NotificationIngestion(
                emptySet(),
                object : TransactionParser {
                    override suspend fun parse(input: NotificationEnvelope): ParseResult =
                        error("Unexpected parse")
                },
                object : ParsedPurchaseSink {
                    override suspend fun persist(
                        observationId: String,
                        transaction: ParsedTransaction,
                    ) = error("Unexpected storage")
                },
            )
        assertEquals(IngestionResult.UNSUPPORTED_SOURCE, pipeline.ingest(envelope))
    }

    @Test
    fun successfulReplayUsesSameIdAndAmbiguousInputIsNotStored() = runTest {
        val ids = mutableListOf<String>()
        val pipeline =
            NotificationIngestion(
                setOf(envelope.packageName),
                DeterministicTransactionParser(),
                object : ParsedPurchaseSink {
                    override suspend fun persist(
                        observationId: String,
                        transaction: ParsedTransaction,
                    ) {
                        ids.add(observationId)
                    }
                },
            )
        assertEquals(IngestionResult.STORED, pipeline.ingest(envelope))
        assertEquals(IngestionResult.STORED, pipeline.ingest(envelope))
        assertEquals(ids[0], ids[1])
        assertEquals(IngestionResult.AMBIGUOUS, pipeline.ingest(envelope.copy(title = "Purchase")))
        assertEquals(2, ids.size)
        for (changed in
            listOf(
                envelope.copy(postedAt = envelope.postedAt.plusSeconds(1)),
                envelope.copy(packageName = "another"),
                envelope.copy(subText = ""),
                envelope.copy(text = "changed"),
            )) {
            assertNotEquals(ids[0], NotificationIngestion.fingerprint(changed))
        }
    }
}
