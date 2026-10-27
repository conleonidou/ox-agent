package com.personalagent.benchmark

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.ObservationRepository
import java.time.Instant
import java.util.Collections
import kotlinx.serialization.json.*

/** Authored extraction oracle, not the output of a notification parser. */
@ConsistentCopyVisibility
public data class FixtureTransaction
internal constructor(
    val id: String,
    val occurredAt: Instant,
    val sourcePackage: String,
    val title: String,
    val text: String,
    val merchantDescriptor: String,
    val amountMinor: Long,
    val currency: String,
    val confidence: Double,
) {
    internal fun candidate(scenarioId: String): ObservationCandidate =
        ObservationCandidate(
            id = "synthetic:$scenarioId:$id",
            source = SignalSource.SYNTHETIC,
            occurredAt = occurredAt,
            sourcePackage = sourcePackage,
            normalized =
                mapOf(
                    "type" to "TRANSACTION",
                    "merchant_descriptor" to merchantDescriptor,
                    "amount_minor" to amountMinor.toString(),
                    "currency" to currency,
                ),
            confidence = confidence,
        )
}

public class FixtureScenario
internal constructor(
    public val id: String,
    public val startAt: Instant,
    public val endAt: Instant,
    checkpoints: List<Instant>,
    transactions: List<FixtureTransaction>,
) {
    public val checkpoints: List<Instant> = Collections.unmodifiableList(checkpoints.toList())
    public val transactions: List<FixtureTransaction> =
        Collections.unmodifiableList(transactions.toList())
}

/** Loads only bundled, explicitly selected fictional scenarios; no network or device signals. */
public object SyntheticFixtures {
    public fun bundled(name: String): FixtureScenario {
        require(name in setOf("coffee-lab-weekly", "fictional-banks"))
        val input = checkNotNull(javaClass.getResourceAsStream("/fixtures/$name.json"))
        return input.bufferedReader(Charsets.UTF_8).use { decode(it.readText()) }
    }

    /** Validate the entire document before any repository writes can occur. */
    public fun decode(json: String): FixtureScenario {
        val root = Json.parseToJsonElement(json).jsonObject
        root.keysExactly(
            "schema_version",
            "id",
            "start_at",
            "end_at",
            "checkpoints",
            "transactions",
        )
        require(root.number("schema_version").toIntOrNull() == 1)
        val id = root.identifier("id")
        val start = root.instant("start_at")
        val end = root.instant("end_at")
        require(start <= end)
        val checkpoints =
            root.getValue("checkpoints").jsonArray.map {
                require(it is JsonPrimitive && it.isString)
                Instant.parse(it.content).also(::validateInstant)
            }
        require(checkpoints.isNotEmpty() && checkpoints.all { it in start..end })
        require(checkpoints.zipWithNext().all { (a, b) -> a < b })
        val transactions =
            root.getValue("transactions").jsonArray.map { element ->
                val row = element.jsonObject
                row.keysExactly("id", "occurred_at", "source_package", "title", "text", "expected")
                val expected = row.getValue("expected").jsonObject
                expected.keysExactly(
                    "merchant_descriptor",
                    "amount_minor",
                    "currency",
                    "confidence",
                )
                val amount = requireNotNull(expected.number("amount_minor").toLongOrNull())
                val confidence = requireNotNull(expected.number("confidence").toDoubleOrNull())
                val currency = expected.string("currency")
                val source = row.string("source_package")
                require(amount >= 0 && currency.matches(Regex("[A-Z]{3}")))
                require(confidence.isFinite() && confidence in 0.0..1.0)
                require(
                    source in
                        setOf(
                            "com.example.bank.alpha",
                            "com.example.bank.beta",
                            "com.example.bank.gamma",
                        )
                )
                FixtureTransaction(
                        row.identifier("id"),
                        row.instant("occurred_at"),
                        source,
                        row.string("title"),
                        row.string("text"),
                        expected.string("merchant_descriptor"),
                        amount,
                        currency,
                        confidence,
                    )
                    .also { require(it.occurredAt in start..end) }
            }
        require(transactions.isNotEmpty())
        require(transactions.map { it.id }.distinct().size == transactions.size)
        return FixtureScenario(
            id,
            start,
            end,
            checkpoints,
            transactions.sortedWith(
                compareBy<FixtureTransaction> { it.occurredAt }.thenBy { it.id }
            ),
        )
    }

    private fun JsonObject.keysExactly(vararg names: String) {
        require(keys == names.toSet())
    }

    private fun JsonObject.string(key: String): String {
        val value = getValue(key).jsonPrimitive
        require(value.isString && value.content.isNotBlank())
        return value.content
    }

    private fun JsonObject.number(key: String): String {
        val value = getValue(key).jsonPrimitive
        require(!value.isString && value !== JsonNull)
        return value.content
    }

    private fun JsonObject.identifier(key: String): String =
        string(key).also { require(it.matches(Regex("[a-z0-9][a-z0-9_-]{0,79}"))) }

    private fun JsonObject.instant(key: String): Instant =
        Instant.parse(string(key)).also(::validateInstant)
}

/**
 * Replays a deterministic prefix. Existing IDs are retried safely by the repository, not counted as
 * new inserts. Failures/cancellation propagate; committed observations are preserved for retry.
 * Supply a Clock fixed at the replay cutoff to the repository to reproduce receivedAt timestamps as
 * well.
 */
public class FixtureReplay(private val observations: ObservationRepository) {
    public suspend fun replay(scenario: FixtureScenario, through: Instant): List<String> {
        require(through in scenario.startAt..scenario.endAt)
        return scenario.transactions
            .filter { it.occurredAt <= through }
            .map { observations.ingest(it.candidate(scenario.id)) }
    }
}
