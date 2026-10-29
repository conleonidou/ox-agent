package com.personalagent.domain.offers

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import com.personalagent.domain.offers.CampaignCondition.*
import com.personalagent.domain.offers.CampaignDecodeResult.*
import com.personalagent.domain.offers.CampaignRejection.*
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class CampaignRuleDecoderTest {
    private val rule =
        """{"all": [{"stateIn": ["AT_RISK", "LAPSED"]},
            {"anyOf": [{"eventCount": {"window": "D365", "min": 4}},
                       {"negativeEventAtLeast": "MEDIUM"},
                       {"daysSinceLastPurchase": {"min": 14, "max": 90}}]}]}"""

    private fun doc(
        rule: String = this.rule,
        extra: String = "",
        version: String = "1",
        id: String = "\"winback-1\"",
        synthetic: String = "true",
        validFrom: String = "\"2026-10-01T00:00:00Z\"",
        validUntil: String = "\"2026-12-01T00:00:00Z\"",
    ) =
        """{"version": $version, "id": $id, "merchantId": "merchant-01", "synthetic": $synthetic,
            "validFrom": $validFrom, "validUntil": $validUntil, "rule": $rule$extra}"""

    private fun rejected(json: String) =
        (CampaignRuleDecoder.decode(json) as? Rejected)?.reason
            ?: fail("Accepted hostile input: $json") as Nothing

    @Test
    fun decodesTheTypedRule() {
        val campaign = (CampaignRuleDecoder.decode(doc()) as Accepted).campaign
        assertEquals(
            Campaign(
                "winback-1",
                "merchant-01",
                All(
                    listOf(
                        StateIn(setOf(RelationshipState.AT_RISK, RelationshipState.LAPSED)),
                        AnyOf(
                            listOf(
                                EventCount(EventWindow.D365, 4, null),
                                NegativeEventAtLeast(NegativeEventSeverity.MEDIUM),
                                DaysSinceLastPurchase(14, 90),
                            )
                        ),
                    )
                ),
                Instant.parse("2026-10-01T00:00:00Z"),
                Instant.parse("2026-12-01T00:00:00Z"),
                true,
            ),
            campaign,
        )
    }

    @Test
    fun rejectsStructuralAttacksBeforeParsing() {
        assertEquals(TOO_LARGE, rejected(doc(extra = ", \"pad\": \"${"x".repeat(9000)}\"")))
        assertEquals(TOO_DEEP, rejected("[".repeat(5_000)))
        assertEquals(TOO_DEEP, rejected(doc(rule = "{\"all\":[".repeat(9) + "{}" + "]}".repeat(9))))
        assertEquals(DUPLICATE_FIELD, rejected(doc(extra = ", \"merchantId\": \"merchant-02\"")))
        assertEquals(
            DUPLICATE_FIELD,
            rejected(doc(extra = ", \"merchant\\u0049d\": \"merchant-02\"")),
        )
        assertEquals(
            DUPLICATE_FIELD,
            rejected(doc(extra = ", \"r\\u0075le\": {\"stateIn\": [\"NEW\"]}")),
        )
        assertEquals(
            DUPLICATE_FIELD,
            rejected(doc(rule = """{"eventCount": {"window": "D30", "min": 1, "min": 0}}""")),
        )
    }

    @Test
    fun rejectsMalformedAndUnknownInput() {
        for (bad in listOf("", "not json", "{", "[]", "null", "\"rule\"", doc().dropLast(1))) {
            assertTrue(bad, rejected(bad) in setOf(MALFORMED_JSON, INVALID_VALUE))
        }
        assertEquals(UNKNOWN_FIELD, rejected(doc(extra = ", \"script\": \"fetch('https://x')\"")))
        assertEquals(
            MISSING_FIELD,
            rejected("""{"version": 1, "id": "c", "rule": {"stateIn": ["NEW"]}}"""),
        )
        assertEquals(UNSUPPORTED_VERSION, rejected(doc(version = "2")))
        assertEquals(INVALID_VALUE, rejected(doc(version = "\"1\"")))
        for (op in listOf("eval", "js", "regex", "not", "field", "merchantHistory", "ALL")) {
            assertEquals(op, UNKNOWN_OPERATOR, rejected(doc(rule = """{"$op": "x"}""")))
        }
        assertEquals(
            UNKNOWN_FIELD,
            rejected(doc(rule = """{"eventCount": {"window": "D30", "min": 1, "expr": "x"}}""")),
        )
        assertEquals(
            INVALID_VALUE,
            rejected(doc(rule = """{"stateIn": ["NEW"], "anyOf": [{"stateIn": ["NEW"]}]}""")),
        )
        assertEquals(INVALID_VALUE, rejected(doc(rule = "{}")))
        assertEquals(INVALID_VALUE, rejected(doc(rule = "\"stateIn\"")))
    }

    @Test
    fun rejectsWrongTypesAndValues() {
        val badRules =
            listOf(
                """{"stateIn": ["at_risk"]}""",
                """{"stateIn": ["AT_RISK", "AT_RISK"]}""",
                """{"stateIn": "AT_RISK"}""",
                """{"stateIn": [1]}""",
                """{"eventCount": {"window": "D7", "min": 1}}""",
                """{"eventCount": {"window": "D30", "min": "1"}}""",
                """{"eventCount": {"window": "D30", "min": 1.5}}""",
                """{"eventCount": {"window": "D30", "min": 1e3}}""",
                """{"eventCount": {"window": "D30", "min": 99999999999}}""",
                """{"eventCount": {"window": "D30", "min": null}}""",
                """{"eventCount": {"window": "D30", "min": true}}""",
                """{"negativeEventAtLeast": "CRITICAL"}""",
                """{"negativeEventAtLeast": ["HIGH"]}""",
                """{"all": {"stateIn": ["NEW"]}}""",
            )
        for (bad in badRules) assertEquals(bad, INVALID_VALUE, rejected(doc(rule = bad)))
        assertEquals(INVALID_VALUE, rejected(doc(synthetic = "\"true\"")))
        assertEquals(INVALID_VALUE, rejected(doc(synthetic = "1")))
        assertEquals(INVALID_VALUE, rejected(doc(id = "42")))
        assertEquals(INVALID_VALUE, rejected(doc(validFrom = "\"yesterday\"")))
        assertEquals(INVALID_VALUE, rejected(doc(validFrom = "1767225600")))
    }

    @Test
    fun rejectsConstraintViolations() {
        val leaf = """{"stateIn": ["NEW"]}"""
        val badRules =
            listOf(
                """{"all": []}""",
                """{"anyOf": [${List(9) { leaf }.joinToString()}]}""",
                """{"stateIn": [${RelationshipState.entries.joinToString { "\"$it\"" } }, "X"]}""",
                """{"eventCount": {"window": "D30"}}""",
                """{"eventCount": {"window": "D30", "min": 5, "max": 4}}""",
                """{"eventCount": {"window": "D30", "min": -1}}""",
                """{"eventCount": {"window": "D30", "max": 1001}}""",
                """{"daysSinceLastPurchase": {}}""",
                """{"daysSinceLastPurchase": {"max": 731}}""",
                "{\"all\":[".repeat(4) + leaf + "]}".repeat(4),
                """{"all": [${List(8) { """{"anyOf": [$leaf, $leaf, $leaf]}""" }.joinToString()}]}""",
            )
        for (bad in badRules) {
            assertTrue(bad, rejected(doc(rule = bad)) in setOf(CONSTRAINT_VIOLATION, INVALID_VALUE))
        }
        assertEquals(CONSTRAINT_VIOLATION, rejected(doc(id = "\"../../etc\"")))
        assertEquals(CONSTRAINT_VIOLATION, rejected(doc(id = "\"\"")))
        assertEquals(
            CONSTRAINT_VIOLATION,
            rejected(
                doc(validFrom = "\"2026-12-01T00:00:00Z\"", validUntil = "\"2026-10-01T00:00:00Z\"")
            ),
        )
        assertEquals(
            CONSTRAINT_VIOLATION,
            rejected(
                doc(validFrom = "\"2026-01-01T00:00:00Z\"", validUntil = "\"2028-01-01T00:00:00Z\"")
            ),
        )
    }

    @Test
    fun arbitraryInputNeverThrows() {
        val base = doc()
        val random = java.util.Random(11)
        val alphabet = "{}[]\",:\\u0123456789abcdeE.-+ tnrfl"
        repeat(5000) {
            val chars = base.toCharArray()
            repeat(1 + random.nextInt(4)) {
                chars[random.nextInt(chars.size)] = alphabet[random.nextInt(alphabet.length)]
            }
            CampaignRuleDecoder.decode(String(chars))
            CampaignRuleDecoder.decode(base.take(random.nextInt(base.length)))
        }
    }
}
