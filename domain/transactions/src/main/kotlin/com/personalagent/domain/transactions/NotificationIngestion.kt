package com.personalagent.domain.transactions

import java.security.MessageDigest

public interface ParsedPurchaseSink {
    public suspend fun persist(observationId: String, transaction: ParsedTransaction)
}

public enum class IngestionResult {
    STORED,
    UNSUPPORTED_SOURCE,
    NOT_A_PURCHASE,
    AMBIGUOUS,
}

/** Raw fields live only in the bounded in-memory adapter queue. */
public class NotificationIngestion(
    private val allowedPackages: Set<String>,
    private val parser: TransactionParser,
    private val sink: ParsedPurchaseSink,
) {
    public suspend fun ingest(envelope: NotificationEnvelope): IngestionResult {
        if (envelope.packageName !in allowedPackages) return IngestionResult.UNSUPPORTED_SOURCE
        return when (val parsed = parser.parse(envelope)) {
            is ParseResult.Success -> {
                sink.persist(fingerprint(envelope), parsed.value)
                IngestionResult.STORED
            }
            is ParseResult.Ambiguous -> IngestionResult.AMBIGUOUS
            is ParseResult.NotTransaction -> IngestionResult.NOT_A_PURCHASE
        }
    }

    public companion object {
        public fun fingerprint(envelope: NotificationEnvelope): String {
            val fields =
                listOf(
                    envelope.packageName,
                    envelope.postedAt.toString(),
                    envelope.title,
                    envelope.text,
                    envelope.subText,
                    envelope.category,
                )
            val encoded = fields.joinToString("") { if (it == null) "-1:" else "${it.length}:$it" }
            val hash =
                MessageDigest.getInstance("SHA-256").digest(encoded.toByteArray(Charsets.UTF_8))
            return "notification:" + hash.joinToString("") { "%02x".format(it) }
        }
    }
}
