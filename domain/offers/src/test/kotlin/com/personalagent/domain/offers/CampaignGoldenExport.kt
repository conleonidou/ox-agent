package com.personalagent.domain.offers

import com.personalagent.core.model.Merchant
import com.personalagent.core.model.MerchantRelationship
import com.personalagent.core.model.NegativeEvent
import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.Observation
import com.personalagent.core.model.ObservationCandidate
import com.personalagent.core.model.RelationshipFeatures
import com.personalagent.core.model.RelationshipState
import com.personalagent.core.model.RelationshipType
import com.personalagent.core.model.SignalSource
import com.personalagent.core.testing.GoldenFixtures
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.Duration
import java.time.Instant
import org.junit.Test

/**
 * Golden fixtures for the TypeScript campaign port (mobile/src/core/campaigns): every decoder
 * verdict over a corpus of valid, invalid and hostile rule JSON, and every evaluation over a matrix
 * of campaigns, Life Graph entries, times and memories.
 */
class CampaignGoldenExport {
    private val at = Instant.parse("2026-10-29T10:00:00Z")

    private fun root(
        rule: String,
        id: String = "\"winback-1\"",
        merchant: String = "\"merchant-01\"",
        synthetic: String = "true",
        from: String = "\"2026-10-19T10:00:00Z\"",
        until: String = "\"2026-11-08T10:00:00Z\"",
        version: String = "1",
    ) =
        "{\"version\":$version,\"id\":$id,\"merchantId\":$merchant,\"synthetic\":$synthetic," +
            "\"validFrom\":$from,\"validUntil\":$until,\"rule\":$rule}"

    private val state = "{\"stateIn\":[\"AT_RISK\",\"LAPSED\"]}"

    private fun nested(depth: Int): String =
        if (depth == 1) state else "{\"all\":[${nested(depth - 1)}]}"

    private val corpus: List<String> =
        listOf(
            // Accepted.
            root(state),
            root("{\"all\":[$state,{\"eventCount\":{\"window\":\"D365\",\"min\":4}}]}"),
            root(
                "{\"anyOf\":[{\"negativeEventAtLeast\":\"MEDIUM\"},{\"daysSinceLastPurchase\":{\"min\":14,\"max\":60}}]}"
            ),
            root("{\"eventCount\":{\"window\":\"D30\",\"max\":0}}"),
            root("{\"daysSinceLastPurchase\":{\"max\":730}}"),
            root("{\"eventCount\":{\"min\":1000,\"window\":\"D90\"}}"),
            root(nested(4)),
            root(state, synthetic = "false"),
            root(state, id = "\"a.b_c:d-e\""),
            root(state, until = "\"2027-10-19T10:00:00Z\""),
            root(state, from = "\"2026-10-19T10:00:00.5Z\""),
            " \n" + root(state) + "\t ",
            root(
                "{\"stateIn\":[\"NEW\",\"OCCASIONAL\",\"REGULAR\",\"AT_RISK\",\"LAPSED\",\"RETURNED\",\"DORMANT\"]}"
            ),
            root("{\"all\":[$state,$state,$state,$state,$state,$state,$state,$state]}"),
            root(state, id = "\"w\\u0069nback\""),
            // Size and nesting.
            root(state) + " ".repeat(CampaignRuleDecoder.MAX_INPUT_CHARS),
            "[".repeat(17) + "]".repeat(17),
            "[".repeat(16) + "]".repeat(16),
            root(nested(5)),
            root(
                "{\"all\":[" +
                    List(8) { "{\"anyOf\":[$state,$state,$state]}" }.joinToString(",") +
                    "]}"
            ),
            // Duplicate keys, including after unescaping.
            "{\"version\":1,\"version\":1}",
            root(state).replaceFirst("\"id\"", "\"i\\u0064\":\"x\",\"id\""),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":1,\"min\":2}}"),
            // Malformed JSON.
            "",
            "{",
            root(state) + "}",
            root(state).dropLast(1) + ",}",
            "{'version':1}",
            "{version:1}",
            root(state) + root(state),
            "null",
            // Version and root.
            root(state, version = "2"),
            root(state, version = "1.0"),
            root(state, version = "\"1\""),
            root(state, version = "01"),
            root(state, version = "1e0"),
            root(state, version = "-1"),
            root(state, version = "null"),
            root(state, version = "true"),
            root(state, version = "1234567890"),
            "[]",
            "\"campaign\"",
            "{}",
            root(state).replaceFirst("{", "{\"script\":\"return true\","),
            root(state).replace(",\"rule\":$state", ""),
            // Field types.
            root(state, id = "1"),
            root(state, id = "null"),
            root(state, synthetic = "\"true\""),
            root(state, synthetic = "1"),
            root(state, synthetic = "TRUE"),
            root(state, from = "1767225600000"),
            root(state, from = "\"2026-02-30T00:00:00Z\""),
            root(state, from = "\"2026-10-19\""),
            root(state, from = "\"2026-10-19T10:00Z\""),
            root(state, from = "\"2026-10-19T10:00:00+01:00\""),
            root(state, from = "\"2026-10-19 10:00:00Z\""),
            // Operators.
            root("{\"not\":$state}"),
            root("{\"stateIn\":[\"LAPSED\"],\"all\":[$state]}"),
            root("{}"),
            root("[]"),
            root("\"all\""),
            root("{\"stateIn\":[]}"),
            root("{\"stateIn\":[\"LAPSED\",\"LAPSED\"]}"),
            root("{\"stateIn\":[\"lapsed\"]}"),
            root("{\"stateIn\":\"LAPSED\"}"),
            root("{\"stateIn\":[1]}"),
            root(
                "{\"stateIn\":[\"NEW\",\"OCCASIONAL\",\"REGULAR\",\"AT_RISK\",\"LAPSED\",\"RETURNED\",\"DORMANT\",\"NEW\",\"LAPSED\"]}"
            ),
            root("{\"all\":[]}"),
            root("{\"all\":[$state,$state,$state,$state,$state,$state,$state,$state,$state]}"),
            root("{\"all\":$state}"),
            root("{\"anyOf\":[{\"not\":$state}]}"),
            root("{\"eventCount\":{\"window\":\"D7\",\"min\":1}}"),
            root("{\"eventCount\":{\"min\":1}}"),
            root("{\"eventCount\":{\"window\":\"D30\"}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":-1}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":1001}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":5,\"max\":4}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":null}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":1.5}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":\"1\"}}"),
            root("{\"eventCount\":{\"window\":\"D30\",\"min\":1,\"step\":1}}"),
            root("{\"eventCount\":[\"D30\",1]}"),
            root("{\"daysSinceLastPurchase\":{}}"),
            root("{\"daysSinceLastPurchase\":{\"min\":731}}"),
            root("{\"daysSinceLastPurchase\":{\"max\":-0}}"),
            root("{\"negativeEventAtLeast\":\"CRITICAL\"}"),
            root("{\"negativeEventAtLeast\":[\"HIGH\"]}"),
            root("{\"negativeEventAtLeast\":null}"),
            // Campaign constraints.
            root(state, id = "\"bad id\""),
            root(state, id = "\"\""),
            root(state, id = "\"-leading\""),
            root(state, id = "\"" + "a".repeat(129) + "\""),
            root(state, merchant = "\" \""),
            root(state, merchant = "\"" + "m".repeat(257) + "\""),
            root(state, until = "\"2026-10-19T10:00:00Z\""),
            root(state, until = "\"2026-10-18T10:00:00Z\""),
            root(state, until = "\"2027-10-20T10:00:00Z\""),
            // Order: an unknown operator and an unknown root field together.
            root("{\"not\":$state}").replaceFirst("{", "{\"extra\":1,"),
        )

    /** Seeded random mutations of a valid rule, as in CampaignRuleDecoderTest's fuzz loop. */
    private val fuzz: List<String> = run {
        val base = root("{\"all\":[$state,{\"eventCount\":{\"window\":\"D365\",\"min\":4}}]}")
        val random = java.util.Random(29)
        val alphabet = "{}[]\",:\\u0123456789abcdeE.-+ tnrfl"
        List(400) {
            if (it % 4 == 3) {
                base.take(random.nextInt(base.length))
            } else {
                val chars = base.toCharArray()
                repeat(1 + random.nextInt(4)) {
                    chars[random.nextInt(chars.size)] = alphabet[random.nextInt(alphabet.length)]
                }
                String(chars)
            }
        }
    }

    private fun describe(c: CampaignCondition): Any =
        when (c) {
            is CampaignCondition.All -> listOf("all", c.conditions.map(::describe))
            is CampaignCondition.AnyOf -> listOf("anyOf", c.conditions.map(::describe))
            is CampaignCondition.StateIn -> listOf("stateIn", c.states.map { it.name }.sorted())
            is CampaignCondition.EventCount -> listOf("eventCount", c.window.name, c.min, c.max)
            is CampaignCondition.DaysSinceLastPurchase -> listOf("days", c.min, c.max)
            is CampaignCondition.NegativeEventAtLeast -> listOf("negative", c.severity.name)
        }

    private fun verdict(json: String): Any =
        when (val r = CampaignRuleDecoder.decode(json)) {
            is CampaignDecodeResult.Rejected -> linkedMapOf("rejected" to r.reason.name)
            is CampaignDecodeResult.Accepted ->
                linkedMapOf(
                    "id" to r.campaign.id,
                    "merchantId" to r.campaign.merchantId,
                    "synthetic" to r.campaign.synthetic,
                    "validFromMillis" to r.campaign.validFrom.toEpochMilli(),
                    "validUntilMillis" to r.campaign.validUntil.toEpochMilli(),
                    "rule" to describe(r.campaign.rule),
                )
        }

    /** A Life Graph entry described so the TypeScript test can rebuild it exactly. */
    private data class EntrySpec(
        val name: String,
        val merchantId: String = "merchant-01",
        val state: RelationshipState = RelationshipState.AT_RISK,
        val confidence: Double = .85,
        val counts: List<Int> = listOf(1, 3, 6),
        val lastSeenDaysAgo: Long = 20,
        val updatedHoursAgo: Long = 1,
        val observed: List<String> = (1..6).map { "obs-$it" },
        val claimed: List<String> = (1..6).map { "obs-$it" },
        val source: SignalSource = SignalSource.SYNTHETIC,
        val negative: Pair<String, NegativeEventSeverity>? = null,
    )

    private val entries =
        listOf(
            EntrySpec("base"),
            EntrySpec(
                "lapsed-high",
                state = RelationshipState.LAPSED,
                negative = "merchant-01" to NegativeEventSeverity.HIGH,
            ),
            EntrySpec("negative-low", negative = "merchant-01" to NegativeEventSeverity.LOW),
            EntrySpec(
                "negative-other-merchant",
                negative = "merchant-02" to NegativeEventSeverity.HIGH,
            ),
            EntrySpec("other-merchant", merchantId = "merchant-02"),
            EntrySpec("low-confidence", confidence = .79),
            EntrySpec("floor-confidence", confidence = .8),
            EntrySpec("provenance-mismatch", claimed = (1..5).map { "obs-$it" }),
            EntrySpec("personal-source", source = SignalSource.TRANSACTION_NOTIFICATION),
            EntrySpec("stale", updatedHoursAgo = 49),
            EntrySpec("analysis-edge", updatedHoursAgo = 48),
            EntrySpec(
                "busy",
                state = RelationshipState.REGULAR,
                counts = listOf(5, 13, 40),
                lastSeenDaysAgo = 0,
            ),
            EntrySpec(
                "two-years",
                state = RelationshipState.DORMANT,
                counts = listOf(0, 0, 0),
                lastSeenDaysAgo = 730,
            ),
        )

    private fun build(s: EntrySpec, now: Instant): IntelligenceEntry {
        val lastSeen = now.minus(Duration.ofDays(s.lastSeenDaysAgo)).minusSeconds(3600)
        val updated = now.minus(Duration.ofHours(s.updatedHoursAgo))
        return IntelligenceEntry(
            Merchant(s.merchantId, "Coffee Lab", "coffee lab", resolutionConfidence = .9),
            MerchantRelationship(
                "rel-1",
                s.merchantId,
                lastSeen.minus(Duration.ofDays(200)),
                lastSeen,
                RelationshipType.REGULAR,
                s.state,
                s.confidence,
                updated,
                RelationshipFeatures(s.counts[0], s.counts[1], s.counts[2], 168.0, 12.0, 2, .8),
                s.claimed.toSet(),
            ),
            emptyList(),
            s.observed.map {
                Observation(
                    ObservationCandidate(it, s.source, lastSeen, null, emptyMap(), .9),
                    lastSeen,
                )
            },
            s.negative?.let { (merchant, severity) ->
                NegativeEvent(
                    "neg-1",
                    merchant,
                    lastSeen.plus(Duration.ofDays(7)),
                    updated,
                    168.0,
                    480.0,
                    .82,
                    severity,
                    setOf("obs-5", "obs-6", "obs-neg"),
                )
            },
        )
    }

    private val rules =
        listOf(
            state,
            "{\"stateIn\":[\"REGULAR\"]}",
            "{\"all\":[$state,{\"eventCount\":{\"window\":\"D365\",\"min\":4}}]}",
            "{\"all\":[$state,{\"negativeEventAtLeast\":\"MEDIUM\"}]}",
            "{\"anyOf\":[{\"negativeEventAtLeast\":\"HIGH\"},{\"daysSinceLastPurchase\":{\"min\":14}}]}",
            "{\"anyOf\":[{\"stateIn\":[\"NEW\"]},{\"negativeEventAtLeast\":\"LOW\"}]}",
            "{\"eventCount\":{\"window\":\"D30\",\"min\":2,\"max\":5}}",
            "{\"eventCount\":{\"window\":\"D90\",\"max\":3}}",
            "{\"daysSinceLastPurchase\":{\"min\":20,\"max\":20}}",
            "{\"daysSinceLastPurchase\":{\"max\":0}}",
            "{\"all\":[{\"anyOf\":[{\"negativeEventAtLeast\":\"HIGH\"},$state]},{\"daysSinceLastPurchase\":{\"min\":1}}]}",
        )

    private val times =
        listOf(
            "before" to at.minus(Duration.ofDays(11)),
            "from" to Instant.parse("2026-10-19T10:00:00Z"),
            "inside" to at,
            "until" to Instant.parse("2026-11-08T10:00:00Z"),
        )

    private fun evaluation(e: CampaignEvaluation): Any =
        when (e) {
            is CampaignEvaluation.Eligible -> listOf("ELIGIBLE", e.evidence.sorted())
            is CampaignEvaluation.Ineligible -> listOf("INELIGIBLE", e.reason.name)
            is CampaignEvaluation.Unresolved -> listOf("UNRESOLVED", e.reason.name)
        }

    @Test
    fun goldenFixtureMatchesTheKotlinCampaignDecoderAndEvaluator() {
        val decoded = (corpus + fuzz).map { linkedMapOf("json" to it, "verdict" to verdict(it)) }
        val evaluations = mutableListOf<List<Any>>()
        for ((r, rule) in rules.withIndex()) for (synthetic in listOf(true, false)) {
            val json = root(rule, synthetic = synthetic.toString())
            val campaign =
                (CampaignRuleDecoder.decode(json) as CampaignDecodeResult.Accepted).campaign
            for ((t, time) in times.withIndex()) for ((s, spec) in
                entries.withIndex()) for (sample in listOf(true, false)) {
                // Entries are dated relative to the evaluation time, like a daily recomputation.
                val result =
                    CampaignEvaluator.evaluate(
                        campaign,
                        build(spec, time.second),
                        sample,
                        time.second,
                    )
                evaluations += listOf(r, synthetic, t, s, sample, evaluation(result))
            }
        }
        GoldenFixtures.check(
            "campaigns.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by CampaignGoldenExport (domain:offers). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "decoder" to decoded,
                "rules" to
                    rules.map { r ->
                        listOf(root(r, synthetic = "true"), root(r, synthetic = "false"))
                    },
                "times" to times.map { listOf(it.first, it.second.toEpochMilli()) },
                "entries" to
                    entries.map { s ->
                        linkedMapOf(
                            "name" to s.name,
                            "merchantId" to s.merchantId,
                            "state" to s.state.name,
                            "confidence" to s.confidence,
                            "counts" to s.counts,
                            "lastSeenDaysAgo" to s.lastSeenDaysAgo,
                            "updatedHoursAgo" to s.updatedHoursAgo,
                            "observed" to s.observed,
                            "claimed" to s.claimed,
                            "source" to s.source.name,
                            "negative" to s.negative?.let { listOf(it.first, it.second.name) },
                        )
                    },
                "evaluationFields" to
                    listOf("rule", "synthetic", "time", "entry", "sample", "result"),
                "evaluations" to evaluations,
            ),
        )
    }
}
