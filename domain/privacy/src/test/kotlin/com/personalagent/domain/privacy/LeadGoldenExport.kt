package com.personalagent.domain.privacy

import com.personalagent.core.testing.GoldenFixtures
import org.junit.Test

/** Golden fixtures for the TypeScript lead review hash and validation (mobile/src/core/leads). */
class LeadGoldenExport {
    private val base =
        listOf("merchant-01", "demo-coffee-lab", "Coffee Lab", "Relevant coffee offers")
    private val summary =
        "I have previously purchased from Coffee Lab and would like to hear about relevant offers."

    private fun case(
        merchantId: String = base[0],
        recipientId: String = base[1],
        recipientName: String = base[2],
        purpose: String = base[3],
        text: String = summary,
        sample: Boolean = true,
    ): Map<String, Any?> {
        val review = runCatching {
            LeadReview(merchantId, recipientId, recipientName, purpose, text, sample)
        }
        return linkedMapOf(
            "review" to listOf(merchantId, recipientId, recipientName, purpose, text, sample),
            "valid" to review.isSuccess,
            "hash" to review.getOrNull()?.hash(),
        )
    }

    @Test
    fun goldenFixtureMatchesTheKotlinLeadReview() {
        val cases =
            listOf(
                case(),
                case(sample = false),
                case(text = "$summary "),
                case(text = "Café Ñandú ☕️ — καλημέρα 👋🏽"),
                case(text = "\uD83D"),
                case(text = "x".repeat(1000)),
                case(text = "x".repeat(1001)),
                case(text = " \t "),
                case(text = ""),
                case(recipientName = "a".repeat(256)),
                case(recipientName = "a".repeat(257)),
                case(merchantId = " "),
                case(purpose = ""),
                case(recipientId = "1:a", recipientName = "b"),
                case(recipientId = "1", recipientName = ":ab"),
                case(merchantId = "merchant:" + " "),
            )
        GoldenFixtures.check(
            "lead-review.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by LeadGoldenExport (domain:privacy). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "reviewFields" to
                    listOf(
                        "merchantId",
                        "recipientId",
                        "recipientName",
                        "purpose",
                        "summary",
                        "sample",
                    ),
                "cases" to cases,
            ),
        )
    }
}
