package com.personalagent.domain.transactions

import com.personalagent.benchmark.SyntheticFixtures
import java.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class TransactionParserTest {
    private val parser = DeterministicTransactionParser()
    private val now = Instant.parse("2026-01-02T08:00:00Z")

    private fun envelope(text: String = "EUR 4.20 at COFFEE LAB NIC using card *1234") =
        NotificationEnvelope("com.example.bank.alpha", now, "Card purchase", text, null, null)

    @Test
    fun goldenDataset() = runTest {
        val rows =
            Json.parseToJsonElement(
                    checkNotNull(javaClass.getResourceAsStream("/transaction-golden.json"))
                        .bufferedReader()
                        .use { it.readText() }
                )
                .jsonArray
        assertEquals(
            50,
            rows.count { it.jsonObject.getValue("outcome").jsonPrimitive.content == "Success" },
        )
        assertEquals(
            30,
            rows.count { it.jsonObject.getValue("outcome").jsonPrimitive.content != "Success" },
        )
        assertEquals(rows.size, rows.map { it.jsonObject.getValue("id") }.toSet().size)
        for (element in rows) {
            val row = element.jsonObject
            fun text(key: String): String? = row.getValue(key).jsonPrimitive.contentOrNull
            val input =
                NotificationEnvelope(
                    text("package_name")!!,
                    Instant.parse(text("posted_at")),
                    text("title"),
                    text("text"),
                    text("sub_text"),
                    text("category"),
                )
            val result = parser.parse(input)
            assertEquals(text("id"), text("outcome"), result.javaClass.simpleName)
            assertEquals(result, parser.parse(input))
            if (result is ParseResult.Success) {
                val expected = row.getValue("expected").jsonObject
                assertEquals(
                    text("id"),
                    expected.getValue("merchant_descriptor").jsonPrimitive.content,
                    result.value.merchantDescriptor,
                )
                assertEquals(
                    expected.getValue("amount_minor").jsonPrimitive.long,
                    result.value.amountMinor,
                )
                assertEquals(
                    expected.getValue("currency").jsonPrimitive.content,
                    result.value.currency,
                )
                assertEquals(now, result.value.occurredAt)
                assertEquals(input.packageName, result.value.sourcePackage)
                assertEquals(TransactionKind.PURCHASE, result.value.transactionKind)
                assertEquals(0.98, result.value.confidence, 0.0)
                assertFalse(result.toString().contains("*1234"))
                assertFalse(result.toString().contains("using card"))
            }
        }
    }

    @Test
    fun independentlyParsesBothReplayFixtures() = runTest {
        for (name in listOf("coffee-lab-weekly", "fictional-banks")) {
            for (row in SyntheticFixtures.bundled(name).transactions) {
                val result =
                    parser.parse(
                        NotificationEnvelope(
                            row.sourcePackage,
                            row.occurredAt,
                            row.title,
                            row.text,
                            null,
                            null,
                        )
                    )
                assertTrue("$name/${row.id}", result is ParseResult.Success)
                val parsed = (result as ParseResult.Success).value
                assertEquals(row.merchantDescriptor, parsed.merchantDescriptor)
                assertEquals(row.amountMinor, parsed.amountMinor)
                assertEquals(row.currency, parsed.currency)
                assertEquals(row.occurredAt, parsed.occurredAt)
            }
        }
    }

    @Test
    fun unsupportedSourcesAreRejectedBeforeParsing() = runTest {
        assertEquals(
            ParseResult.NotTransaction("UNSUPPORTED_SOURCE"),
            parser.parse(envelope().copy(packageName = "com.example.bank.alpha.attacker")),
        )
    }

    @Test
    fun unicodeAndDescriptorCleanupPreserveMerchantIdentity() = runTest {
        val result =
            parser.parse(envelope("ＥＵＲ　４.２０ at SQ *Café Δέντρο TERMINAL#AB-12 using card *1234"))
                as ParseResult.Success
        assertEquals("Café Δέντρο", result.value.merchantDescriptor)
        assertEquals(420L, result.value.amountMinor)
    }

    @Test
    fun moneyBoundariesNeverRoundOrOverflow() = runTest {
        for ((amount, minor) in
            mapOf("92233720368547758.07" to Long.MAX_VALUE, "0" to 0L, "0,01" to 1L)) {
            val result =
                parser.parse(envelope("EUR $amount at Coffee Lab using card *1234"))
                    as ParseResult.Success
            assertEquals(minor, result.value.amountMinor)
        }
        for (amount in
            listOf(
                "92233720368547758.08",
                "1e3",
                "1.001",
                "NaN",
                "1,00,000.00",
                "-1.00",
            )) assertTrue(
            amount,
            parser.parse(envelope("EUR $amount at Coffee Lab using card *1234"))
                is ParseResult.Ambiguous,
        )
    }

    @Test
    fun conflictingContextAndBoundedInputFailClosedWithoutEchoingText() = runTest {
        val inputs =
            listOf(
                envelope().copy(subText = "Another purchase EUR 8.00 at PRIVATE MERCHANT"),
                envelope().copy(subText = "Another purchase 8.00 EUR at PRIVATE MERCHANT"),
                envelope().copy(text = "PRIVATE MERCHANT".repeat(400)),
                envelope().copy(postedAt = Instant.MAX),
                envelope("EUR 4.20 at PRIVATE MERCHANT *987654 using card *1234"),
            )
        for (input in inputs) {
            val result = parser.parse(input)
            assertTrue(result is ParseResult.Ambiguous)
            assertFalse(result.toString().contains("PRIVATE MERCHANT"))
        }
        assertTrue(
            parser.parse(envelope().copy(subText = "Payment failed")) is ParseResult.NotTransaction
        )
        assertTrue(parser.parse(envelope().copy(text = null)) is ParseResult.NotTransaction)
    }
}
