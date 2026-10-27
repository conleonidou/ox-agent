package com.personalagent.domain.transactions

import com.personalagent.core.model.validateInstant
import java.text.Normalizer
import java.time.Instant
import java.util.Locale

public data class NotificationEnvelope(
    val packageName: String,
    val postedAt: Instant,
    val title: String?,
    val text: String?,
    val subText: String?,
    val category: String?,
)

public enum class TransactionKind {
    PURCHASE
}

public data class ParsedTransaction(
    val merchantDescriptor: String?,
    val amountMinor: Long?,
    val currency: String?,
    val transactionKind: TransactionKind,
    val confidence: Double,
    val occurredAt: Instant,
    val sourcePackage: String,
)

public sealed interface ParseResult {
    public data class Success(val value: ParsedTransaction) : ParseResult

    public data class NotTransaction(val reason: String) : ParseResult

    public data class Ambiguous(val reasons: List<String>) : ParseResult
}

public interface TransactionParser {
    public suspend fun parse(input: NotificationEnvelope): ParseResult
}

/** Exact fictional-bank purchase grammars. No I/O, raw-text logging or model fallback. */
public class DeterministicTransactionParser : TransactionParser {
    override suspend fun parse(input: NotificationEnvelope): ParseResult {
        val grammar =
            grammars[input.packageName] ?: return ParseResult.NotTransaction("UNSUPPORTED_SOURCE")
        val fields = listOf(input.title, input.text, input.subText, input.category)
        if (fields.any { (it?.length ?: 0) > 4096 }) return ambiguous("INPUT_TOO_LONG")
        try {
            validateInstant(input.postedAt)
        } catch (_: IllegalArgumentException) {
            return ambiguous("INVALID_TIMESTAMP")
        }
        val title = normalize(input.title.orEmpty())
        val text = normalize(input.text.orEmpty())
        val context = listOf(title, text, normalize(input.subText.orEmpty())).joinToString(" ")
        if (excluded.containsMatchIn(context))
            return ParseResult.NotTransaction("NON_PURCHASE_OR_UNSETTLED")
        if (text.isEmpty()) return ParseResult.NotTransaction("EMPTY_TEXT")
        val match =
            grammar.matchEntire(text)
                ?: grammars.getValue("com.example.bank.alpha").matchEntire(text)
                ?: return if (transactionHint.containsMatchIn(context))
                    ambiguous("UNSUPPORTED_PURCHASE_FORMAT")
                else ParseResult.NotTransaction("NO_PURCHASE_SIGNAL")
        // Require a completed purchase title even when the body matches a known grammar.
        if (
            title.lowercase(Locale.ROOT) !in
                setOf("card purchase", "payment completed", "purchase completed")
        )
            return ambiguous("MISSING_PURCHASE_TITLE")
        val currency = match.groups["currency"]!!.value.uppercase(Locale.ROOT)
        if (currency !in setOf("EUR", "USD", "GBP")) return ambiguous("UNSUPPORTED_CURRENCY")
        val amount =
            minorUnits(match.groups["amount"]!!.value) ?: return ambiguous("INVALID_AMOUNT")
        val descriptor =
            match.groups["merchant"]!!.value.replace(processor, "").replace(terminal, "").trim()
        if (
            descriptor.length !in 2..160 ||
                descriptor.none { it.isLetter() } ||
                extraMoney.containsMatchIn(descriptor) ||
                conflicting.containsMatchIn(descriptor) ||
                Regex("[*#]\\d{4,}").containsMatchIn(descriptor)
        )
            return ambiguous("AMBIGUOUS_MERCHANT")
        // Additional text can carry a second transaction or contradictory amount; never merge it.
        if (
            extraMoney.containsMatchIn(title) ||
                extraMoney.containsMatchIn(normalize(input.subText.orEmpty()))
        )
            return ambiguous("MULTIPLE_AMOUNTS")
        return ParseResult.Success(
            ParsedTransaction(
                descriptor,
                amount,
                currency,
                TransactionKind.PURCHASE,
                0.98,
                input.postedAt,
                input.packageName,
            )
        )
    }

    private fun normalize(value: String): String =
        Normalizer.normalize(value, Normalizer.Form.NFKC).replace(Regex("[\\p{Z}\\s]+"), " ").trim()

    private fun ambiguous(reason: String): ParseResult = ParseResult.Ambiguous(listOf(reason))

    private fun minorUnits(value: String): Long? {
        val canonical =
            when {
                Regex("\\d+(?:[.,]\\d{2})?").matches(value) -> value.replace(',', '.')
                Regex("[1-9]\\d{0,2}(?:,\\d{3})+\\.\\d{2}").matches(value) -> value.replace(",", "")
                Regex("[1-9]\\d{0,2}(?:\\.\\d{3})+,\\d{2}").matches(value) ->
                    value.replace(".", "").replace(',', '.')
                else -> return null
            }
        return try {
            canonical.toBigDecimal().movePointRight(2).longValueExact()
        } catch (_: ArithmeticException) {
            null
        } catch (_: NumberFormatException) {
            null
        }
    }

    private companion object {
        val money = "(?<currency>[A-Za-z]{3}) (?<amount>[0-9][0-9.,]*)"
        val grammars =
            mapOf(
                "com.example.bank.alpha" to
                    Regex(
                        "$money at (?<merchant>.+?) using card \\*\\d{4}",
                        RegexOption.IGNORE_CASE,
                    ),
                "com.example.bank.beta" to
                    Regex(
                        "Paid $money to (?<merchant>.+?); card ending \\d{4}",
                        RegexOption.IGNORE_CASE,
                    ),
                "com.example.bank.gamma" to
                    Regex(
                        "Card purchase: (?<merchant>.+?) \\| $money \\| card \\*{4}\\d{4}",
                        RegexOption.IGNORE_CASE,
                    ),
            )
        val excluded =
            Regex(
                "\\b(declined|pending|reversed|reversal|refund|refunded|transfer|withdrawal|cashback|verification|OTP|failed|cancelled|canceled|authorization|authorisation)\\b",
                RegexOption.IGNORE_CASE,
            )
        val transactionHint =
            Regex("\\b(purchase|paid|payment|spent|debited)\\b", RegexOption.IGNORE_CASE)
        val processor = Regex("^(?:PAYPAL|SQ) \\*\\s*", RegexOption.IGNORE_CASE)
        val terminal = Regex(" (?:TERM|TERMINAL)#[A-Za-z0-9-]+$", RegexOption.IGNORE_CASE)
        val extraMoney =
            Regex("\\b[A-Za-z]{3}\\s+[0-9]|\\b[0-9][0-9.,]*\\s+[A-Za-z]{3}\\b|[€$£]\\s*[0-9]")
        val conflicting =
            Regex("\\b(paid|purchase|using card|card ending)\\b|[|;]", RegexOption.IGNORE_CASE)
    }
}
