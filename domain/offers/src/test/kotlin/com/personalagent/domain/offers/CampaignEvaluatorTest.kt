package com.personalagent.domain.offers

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.domain.offers.CampaignCondition.*
import com.personalagent.domain.offers.CampaignEvaluation.*
import java.time.Duration
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class CampaignEvaluatorTest {
    private val at = Instant.parse("2026-10-29T10:00:00Z")
    private val lastSeen = at.minus(Duration.ofDays(20))
    private val ids = (1..6).map { "obs-$it" }

    private fun observation(id: String, source: SignalSource = SignalSource.SYNTHETIC) =
        Observation(
            ObservationCandidate(
                id = id,
                source = source,
                occurredAt = lastSeen,
                normalized = emptyMap(),
                confidence = .9,
            ),
            lastSeen,
        )

    private fun entry(
        state: RelationshipState = RelationshipState.AT_RISK,
        confidence: Double = .85,
        counts: Triple<Int, Int, Int> = Triple(1, 3, 6),
        observationIds: List<String> = ids,
        negative: NegativeEvent? = null,
        updatedAt: Instant = at.minusSeconds(3600),
        source: SignalSource = SignalSource.SYNTHETIC,
    ) =
        IntelligenceEntry(
            Merchant("merchant-01", "Coffee Lab", "coffee lab", resolutionConfidence = .9),
            MerchantRelationship(
                "rel-1",
                "merchant-01",
                lastSeen.minus(Duration.ofDays(200)),
                lastSeen,
                RelationshipType.REGULAR,
                state,
                confidence,
                updatedAt,
                RelationshipFeatures(counts.first, counts.second, counts.third, 168.0, 12.0, 2, .8),
                observationIds.toSet(),
            ),
            emptyList(),
            observationIds.map { observation(it, source) },
            negative,
        )

    private fun negative(severity: NegativeEventSeverity, merchant: String = "merchant-01") =
        NegativeEvent(
            "neg-1",
            merchant,
            lastSeen.plus(Duration.ofDays(7)),
            at.minusSeconds(3600),
            168.0,
            480.0,
            .82,
            severity,
            setOf("obs-5", "obs-6", "obs-neg"),
        )

    private fun campaign(
        rule: CampaignCondition,
        synthetic: Boolean = true,
        from: Instant = at.minus(Duration.ofDays(10)),
        until: Instant = at.plus(Duration.ofDays(10)),
        merchant: String = "merchant-01",
    ) = Campaign("winback-1", merchant, rule, from, until, synthetic)

    private fun eval(
        rule: CampaignCondition,
        entry: IntelligenceEntry = entry(),
        sample: Boolean = true,
    ) = CampaignEvaluator.evaluate(campaign(rule), entry, sample, at)

    private val atRisk = StateIn(setOf(RelationshipState.AT_RISK, RelationshipState.LAPSED))

    @Test
    fun eachOperatorEvaluatesDeterministically() {
        assertEquals(Eligible("winback-1", ids.toSet()), eval(atRisk))
        assertEquals(
            Ineligible("winback-1", IneligibleReason.RULE_NOT_MET),
            eval(StateIn(setOf(RelationshipState.REGULAR))),
        )
        assertTrue(eval(EventCount(EventWindow.D365, 6, 6)) is Eligible)
        assertTrue(eval(EventCount(EventWindow.D365, 7, null)) is Ineligible)
        assertTrue(eval(EventCount(EventWindow.D90, null, 3)) is Eligible)
        assertTrue(eval(EventCount(EventWindow.D30, 2, null)) is Ineligible)
        assertTrue(eval(DaysSinceLastPurchase(20, 20)) is Eligible)
        assertTrue(eval(DaysSinceLastPurchase(21, null)) is Ineligible)
        assertTrue(eval(DaysSinceLastPurchase(null, 19)) is Ineligible)
        assertTrue(eval(NegativeEventAtLeast(NegativeEventSeverity.LOW)) is Ineligible)
    }

    @Test
    fun negativeEventSeverityIsOrderedAndContributesProvenance() {
        val withMedium = entry(negative = negative(NegativeEventSeverity.MEDIUM))
        assertEquals(
            Eligible("winback-1", ids.toSet() + "obs-neg"),
            eval(NegativeEventAtLeast(NegativeEventSeverity.LOW), withMedium),
        )
        assertTrue(eval(NegativeEventAtLeast(NegativeEventSeverity.MEDIUM), withMedium) is Eligible)
        assertTrue(eval(NegativeEventAtLeast(NegativeEventSeverity.HIGH), withMedium) is Ineligible)
        val otherMerchant = entry(negative = negative(NegativeEventSeverity.HIGH, "merchant-02"))
        assertTrue(
            eval(NegativeEventAtLeast(NegativeEventSeverity.LOW), otherMerchant) is Ineligible
        )
    }

    @Test
    fun compositionAddsEvidenceOnlyFromSatisfiedBranches() {
        val withHigh = entry(negative = negative(NegativeEventSeverity.HIGH))
        val failedBranch =
            All(
                listOf(
                    NegativeEventAtLeast(NegativeEventSeverity.LOW),
                    StateIn(setOf(RelationshipState.NEW)),
                )
            )
        assertEquals(
            Eligible("winback-1", ids.toSet()),
            eval(AnyOf(listOf(failedBranch, atRisk)), withHigh),
        )
        assertEquals(
            Ineligible("winback-1", IneligibleReason.RULE_NOT_MET),
            eval(All(listOf(atRisk, EventCount(EventWindow.D365, 10, null))), withHigh),
        )
        assertEquals(
            Eligible("winback-1", ids.toSet() + "obs-neg"),
            eval(All(listOf(atRisk, NegativeEventAtLeast(NegativeEventSeverity.HIGH))), withHigh),
        )
    }

    @Test
    fun boundariesAreCheckedBeforeEvidence() {
        val low = entry(confidence = .5)
        assertEquals(
            Ineligible("winback-1", IneligibleReason.WRONG_MERCHANT),
            CampaignEvaluator.evaluate(campaign(atRisk, merchant = "merchant-02"), low, true, at),
        )
        assertEquals(
            Ineligible("winback-1", IneligibleReason.SAMPLE_BOUNDARY),
            CampaignEvaluator.evaluate(campaign(atRisk), entry(), false, at),
        )
        assertEquals(
            Ineligible("winback-1", IneligibleReason.SAMPLE_BOUNDARY),
            CampaignEvaluator.evaluate(campaign(atRisk, synthetic = false), entry(), true, at),
        )
        assertEquals(
            Ineligible("winback-1", IneligibleReason.NOT_YET_VALID),
            CampaignEvaluator.evaluate(campaign(atRisk, from = at.plusMillis(1)), entry(), true, at),
        )
        assertTrue(
            CampaignEvaluator.evaluate(campaign(atRisk, from = at), entry(), true, at) is Eligible
        )
        assertEquals(
            Ineligible("winback-1", IneligibleReason.EXPIRED),
            CampaignEvaluator.evaluate(campaign(atRisk, until = at), entry(), true, at),
        )
    }

    @Test
    fun uncertainEvidenceStaysUnresolved() {
        assertEquals(
            Unresolved("winback-1", UnresolvedReason.LOW_CONFIDENCE),
            eval(atRisk, entry(confidence = .79)),
        )
        assertTrue(eval(atRisk, entry(confidence = LocalEvidence.MIN_CONFIDENCE)) is Eligible)
        val personal = campaign(atRisk, synthetic = false)
        assertEquals(
            Unresolved("winback-1", UnresolvedReason.SYNTHETIC_EVIDENCE),
            CampaignEvaluator.evaluate(personal, entry(), false, at),
        )
        assertTrue(
            CampaignEvaluator.evaluate(
                personal,
                entry(source = SignalSource.TRANSACTION_NOTIFICATION),
                false,
                at,
            ) is Eligible
        )
        val stale = at.minus(CampaignEvaluator.MAX_ANALYSIS_AGE).minusSeconds(1)
        assertEquals(
            Unresolved("winback-1", UnresolvedReason.ANALYSIS_NOT_CURRENT),
            eval(atRisk, entry(updatedAt = stale)),
        )
        assertEquals(
            Unresolved("winback-1", UnresolvedReason.ANALYSIS_NOT_CURRENT),
            eval(atRisk, entry(updatedAt = at.plusSeconds(1))),
        )
    }

    @Test
    fun deletedEvidenceInvalidatesEligibility() {
        val rule = All(listOf(atRisk, EventCount(EventWindow.D365, 6, null)))
        assertTrue(eval(rule) is Eligible)
        // Observation deleted but the relationship not yet recomputed: provenance no longer holds.
        val pending = entry().let { it.copy(observations = it.observations.drop(1)) }
        assertEquals(
            Unresolved("winback-1", UnresolvedReason.PROVENANCE_MISMATCH),
            eval(rule, pending),
        )
        // After recomputation from the remaining evidence the rule is no longer met.
        val recomputed = entry(counts = Triple(1, 3, 5), observationIds = ids.drop(1))
        assertEquals(Ineligible("winback-1", IneligibleReason.RULE_NOT_MET), eval(rule, recomputed))
    }

    @Test
    fun constructionEnforcesLimits() {
        val leaf = atRisk
        var tree: CampaignCondition = leaf
        repeat(CampaignLimits.MAX_DEPTH - 1) { tree = All(listOf(tree)) }
        assertEquals(CampaignLimits.MAX_DEPTH, tree.depth)
        assertThrows(IllegalArgumentException::class.java) { All(listOf(tree)) }
        assertThrows(IllegalArgumentException::class.java) { All(emptyList()) }
        assertThrows(IllegalArgumentException::class.java) {
            AnyOf(List(CampaignLimits.MAX_CHILDREN + 1) { leaf })
        }
        val wide = All(List(CampaignLimits.MAX_CHILDREN) { AnyOf(List(2) { leaf }) })
        assertEquals(1 + 8 * 3, wide.nodes)
        assertThrows(IllegalArgumentException::class.java) {
            All(List(CampaignLimits.MAX_CHILDREN) { AnyOf(List(3) { leaf }) })
        }
        assertThrows(IllegalArgumentException::class.java) {
            All(
                List(CampaignLimits.MAX_CHILDREN) {
                    AnyOf(List(CampaignLimits.MAX_CHILDREN) { leaf })
                }
            )
        }
        assertThrows(IllegalArgumentException::class.java) { StateIn(emptySet()) }
        assertThrows(IllegalArgumentException::class.java) {
            EventCount(EventWindow.D30, null, null)
        }
        assertThrows(IllegalArgumentException::class.java) { EventCount(EventWindow.D30, 5, 4) }
        assertThrows(IllegalArgumentException::class.java) { EventCount(EventWindow.D30, -1, null) }
        assertThrows(IllegalArgumentException::class.java) { DaysSinceLastPurchase(null, 731) }
        assertThrows(IllegalArgumentException::class.java) {
            Campaign("bad id", "m", leaf, at, at.plusSeconds(1), true)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Campaign("c", "m", leaf, at, at, true)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Campaign("c", "m", leaf, at, at.plus(Duration.ofDays(367)), true)
        }
    }
}
