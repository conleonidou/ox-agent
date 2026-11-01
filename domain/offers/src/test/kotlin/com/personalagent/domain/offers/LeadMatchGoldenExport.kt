package com.personalagent.domain.offers

import com.personalagent.core.model.Merchant
import com.personalagent.core.model.MerchantRelationship
import com.personalagent.core.model.Observation
import com.personalagent.core.model.ObservationCandidate
import com.personalagent.core.model.RelationshipFeatures
import com.personalagent.core.model.RelationshipState
import com.personalagent.core.model.RelationshipType
import com.personalagent.core.model.SignalSource
import com.personalagent.core.testing.GoldenFixtures
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.Instant
import org.junit.Test

/** Golden fixtures for the TypeScript lead matcher (mobile/src/core/leads). */
class LeadMatchGoldenExport {
    private val now = Instant.parse("2026-03-27T08:00:00Z")

    private fun entry(
        merchantId: String,
        confidence: Double,
        count365: Int,
        source: SignalSource,
        mismatch: Boolean,
    ): IntelligenceEntry {
        val obs = (1..3).map { "$merchantId-obs-$it" }
        return IntelligenceEntry(
            Merchant(merchantId, "Coffee Lab", "COFFEE LAB", resolutionConfidence = .9),
            MerchantRelationship(
                "rel-$merchantId",
                merchantId,
                now.minusSeconds(86_400L * 90),
                now.minusSeconds(86_400L * 35),
                RelationshipType.REGULAR,
                RelationshipState.LAPSED,
                confidence,
                now,
                RelationshipFeatures(0, minOf(count365, 8), count365, 168.0, 6.0, 5, .8),
                (if (mismatch) obs.drop(1) else obs).toSet(),
            ),
            emptyList(),
            obs.map {
                Observation(ObservationCandidate(it, source, now, null, emptyMap(), .9), now)
            },
            null,
        )
    }

    @Test
    fun goldenFixtureMatchesTheKotlinLeadMatcher() {
        val partner =
            MerchantPartner(
                "demo-coffee-lab",
                "merchant-01",
                "Coffee Lab",
                "Relevant coffee offers",
                true,
            )
        val cases = mutableListOf<Map<String, Any?>>()
        for (merchantId in listOf("merchant-01", "merchant-02")) for (confidence in
            listOf(.79, .8, .98)) for (count365 in listOf(3, 4, 8)) for (source in
            listOf(SignalSource.SYNTHETIC, SignalSource.TRANSACTION_NOTIFICATION)) for (mismatch in
            listOf(false, true)) for (demo in listOf(true, false)) for (sample in
            listOf(true, false)) {
            val match =
                MerchantLeadMatcher.match(
                    entry(merchantId, confidence, count365, source, mismatch),
                    partner.copy(demo = demo),
                    sample,
                )
            cases +=
                linkedMapOf(
                    "merchantId" to merchantId,
                    "confidence" to confidence,
                    "count365" to count365,
                    "source" to source.name,
                    "provenanceMismatch" to mismatch,
                    "partnerDemo" to demo,
                    "sample" to sample,
                    "match" to match?.let { listOf(it.reason, it.suggestedSummary) },
                )
        }
        GoldenFixtures.check(
            "lead-match.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by LeadMatchGoldenExport (domain:offers). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "partner" to
                    listOf(partner.id, partner.merchantId, partner.displayName, partner.purpose),
                "cases" to cases,
            ),
        )
    }
}
