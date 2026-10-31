package com.personalagent.domain.privacy

import com.personalagent.domain.privacy.DestinationClass.*
import com.personalagent.domain.privacy.EgressPurpose.*
import com.personalagent.domain.privacy.PayloadClass.*
import java.io.File
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Golden fixtures for the React Native port (docs/ios-architecture-plan.md, section 5). The Kotlin
 * gate is the reference: the TypeScript gate must reproduce every decision in
 * mobile/test/golden/privacy-gate.json. Regenerate with `OX_EXPORT_GOLDEN=1`; otherwise this test
 * fails when the committed fixture no longer matches the Kotlin gate.
 */
class GoldenFixtureExport {
    private val now = Instant.parse("2026-10-29T10:00:00Z")
    private val clock = Clock.fixed(now, ZoneOffset.UTC)
    private val digest = "a".repeat(64)
    private val gates =
        listOf(
            Triple("production", emptySet(), DeterministicPrivacyGate.DEFAULT_MAX_CONSENT_AGE),
            Triple(
                "all",
                EgressProtocol.entries.toSet(),
                DeterministicPrivacyGate.DEFAULT_MAX_CONSENT_AGE,
            ),
            Triple(
                "explanation",
                setOf(EgressProtocol.LOCAL_MODEL_EXPLANATION_V1),
                DeterministicPrivacyGate.DEFAULT_MAX_CONSENT_AGE,
            ),
            Triple("strict", EgressProtocol.entries.toSet(), Duration.ZERO),
        )
    private val campaigns = listOf(null, "campaign-1", "bad id")
    private val digests = listOf(null, digest, "A".repeat(64))

    private fun exact(
        grantedAt: Instant = now.minusSeconds(60),
        revokedAt: Instant? = null,
        payloadDigest: String = digest,
        campaignId: String? = null,
    ) =
        EgressConsent(
            "receipt",
            ConsentScope.EXACT_DELIVERY,
            MERCHANT_DELIVERY,
            MERCHANT,
            REVIEWED_SUMMARY,
            payloadDigest,
            campaignId,
            grantedAt,
            revokedAt,
        )

    private val maxAge = DeterministicPrivacyGate.DEFAULT_MAX_CONSENT_AGE
    private val consents: List<EgressConsent?> =
        listOf(
            null,
            exact(),
            exact(grantedAt = now.minus(maxAge)),
            exact(grantedAt = now.minus(maxAge).minusMillis(1)),
            exact(grantedAt = now.plusSeconds(1)),
            exact(revokedAt = now),
            exact(payloadDigest = "b".repeat(64)),
            exact(campaignId = "campaign-1"),
            exact()
                .copy(
                    scope = ConsentScope.LOCAL_PREVIEW,
                    purpose = LOCAL_PREVIEW,
                    destination = LOCAL_ONLY,
                ),
        )
    private val protocolTriples =
        listOf(
            Triple(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, ANONYMOUS_CAMPAIGN_RESULT),
            Triple(OFFER_ACTIVATION, CAMPAIGN_SERVICE, OFFER_ACTIVATION_TOKEN),
            Triple(OFFER_ACTIVATION, MERCHANT, OFFER_ACTIVATION_TOKEN),
            Triple(MERCHANT_DELIVERY, MERCHANT, REVIEWED_SUMMARY),
            Triple(EgressPurpose.ANALYTICS, DestinationClass.ANALYTICS, PRIVACY_SAFE_METRIC),
            Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, EXPLANATION_FACTS),
            Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, QUESTION_WITH_FACTS),
            // Non-protocol combinations: consent must not change their outcome.
            Triple(MERCHANT_DELIVERY, MERCHANT, LIFE_GRAPH_HISTORY),
            Triple(MODEL_TOOL_ACTION, MODEL_PROVIDER, EXPLANATION_FACTS),
            Triple(LOCAL_PREVIEW, LOCAL_ONLY, REVIEWED_SUMMARY),
        )
    private val proposals =
        listOf(
            EgressProposal("SEND_EVERYTHING", "MERCHANT", "REVIEWED_SUMMARY"),
            EgressProposal("analytics", "ANALYTICS", "PRIVACY_SAFE_METRIC"),
            EgressProposal("ANALYTICS", "https://x.example", "PRIVACY_SAFE_METRIC"),
            EgressProposal("ANALYTICS", "ANALYTICS", "EVERYTHING"),
            EgressProposal("ANALYTICS", "ANALYTICS", "PRIVACY_SAFE_METRIC"),
            EgressProposal("OFFER_ACTIVATION", "MERCHANT", "OFFER_ACTIVATION_TOKEN", "c"),
            EgressProposal("MERCHANT_DELIVERY", "MERCHANT", "LIFE_GRAPH_HISTORY"),
            EgressProposal("LOCAL_PREVIEW", "LOCAL_ONLY", "RAW_NOTIFICATION"),
            EgressProposal("RELATIONSHIP_EXPLANATION", "MODEL_PROVIDER", "EXPLANATION_FACTS"),
        )

    private val decisions = listOf("ALLOW", "ASK_USER", "DENY")

    private fun decision(d: EgressDecision) =
        when (d) {
            is EgressDecision.Allow -> "ALLOW"
            is EgressDecision.AskUser -> "ASK_USER"
            is EgressDecision.Deny -> "DENY"
        }

    private fun generate(): String {
        val built =
            gates.map { (_, protocols, age) -> DeterministicPrivacyGate(clock, protocols, age) }
        val cases = mutableListOf<List<Any?>>()
        fun case(
            g: Int,
            p: EgressPurpose,
            d: DestinationClass,
            pl: PayloadClass,
            c: Int,
            u: Boolean,
            dg: Int,
            cs: Int,
        ) {
            val result =
                built[g].evaluate(
                    EgressRequest(p, d, pl, campaigns[c], u, digests[dg], consents[cs])
                )
            cases +=
                listOf(
                    g,
                    p.ordinal,
                    d.ordinal,
                    pl.ordinal,
                    c,
                    if (u) 1 else 0,
                    dg,
                    cs,
                    decisions.indexOf(decision(result)),
                    result.reason.ordinal,
                )
        }
        // A: the full matrix without consent, under production, all-protocols and explanation-only.
        for (g in 0..2) for (p in EgressPurpose.entries) for (d in
            DestinationClass.entries) for (pl in PayloadClass.entries) for (c in
            campaigns.indices) for (u in listOf(false, true)) case(g, p, d, pl, c, u, 1, 0)
        // B: digest and consent variants around every protocol, including the zero-age gate.
        for (g in listOf(0, 1, 3)) for ((p, d, pl) in protocolTriples) for (c in
            campaigns.indices) for (u in listOf(false, true)) for (dg in digests.indices) for (cs in
            consents.indices) case(g, p, d, pl, c, u, dg, cs)
        val proposalRows =
            proposals.map {
                val r = built[1].evaluateProposal(it)
                listOf(
                    it.purpose,
                    it.destination,
                    it.payloadClass,
                    it.campaignId,
                    decision(r),
                    r.reason.name,
                )
            }
        val doc =
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by GoldenFixtureExport (domain:privacy). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "nowMillis" to now.toEpochMilli(),
                "enums" to
                    linkedMapOf(
                        "purposes" to EgressPurpose.entries.map { it.name },
                        "destinations" to DestinationClass.entries.map { it.name },
                        "payloads" to PayloadClass.entries.map { it.name },
                        "restricted" to PayloadClass.entries.map { it.restricted },
                        "protocols" to EgressProtocol.entries.map { it.name },
                        "reasons" to EgressReason.entries.map { it.name },
                        "scopes" to ConsentScope.entries.map { it.name },
                        "decisions" to decisions,
                    ),
                "gates" to
                    gates.map { (name, protocols, age) ->
                        linkedMapOf(
                            "name" to name,
                            "protocols" to protocols.map { it.name }.sorted(),
                            "maxConsentAgeMillis" to age.toMillis(),
                        )
                    },
                "campaigns" to campaigns,
                "digests" to digests,
                "consents" to
                    consents.map { c ->
                        c?.let {
                            linkedMapOf(
                                "receiptId" to it.receiptId,
                                "scope" to it.scope.name,
                                "purpose" to it.purpose.name,
                                "destination" to it.destination.name,
                                "payloadClass" to it.payloadClass.name,
                                "payloadDigest" to it.payloadDigest,
                                "campaignId" to it.campaignId,
                                "grantedAtMillis" to it.grantedAt.toEpochMilli(),
                                "revokedAtMillis" to it.revokedAt?.toEpochMilli(),
                            )
                        }
                    },
                "caseFields" to
                    listOf(
                        "gate",
                        "purpose",
                        "destination",
                        "payload",
                        "campaign",
                        "userInitiated",
                        "digest",
                        "consent",
                        "decision",
                        "reason",
                    ),
                "cases" to cases,
                "proposals" to proposalRows,
            )
        return json(doc, 0) + "\n"
    }

    /**
     * Minimal deterministic JSON writer: one case per line keeps diffs reviewable. Cases store enum
     * indices (see "enums" and "caseFields") to keep the fixture small.
     */
    private fun json(v: Any?, depth: Int): String =
        when (v) {
            null -> "null"
            is String ->
                "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
            is Boolean,
            is Int,
            is Long -> v.toString()
            is Map<*, *> -> {
                val pad = "  ".repeat(depth + 1)
                v.entries.joinToString(",\n", "{\n", "\n" + "  ".repeat(depth) + "}") {
                    pad + json(it.key, 0) + ": " + json(it.value, depth + 1)
                }
            }
            is List<*> ->
                if (v.all { it is List<*> }) {
                    val pad = "  ".repeat(depth + 1)
                    v.joinToString(",\n", "[\n", "\n" + "  ".repeat(depth) + "]") {
                        pad + json(it, 0)
                    }
                } else v.joinToString(", ", "[", "]") { json(it, 0) }
            else -> error("Unsupported ${v::class}")
        }

    @Test
    fun goldenFixtureMatchesTheKotlinGate() {
        val file = File("../../mobile/test/golden/privacy-gate.json")
        val generated = generate()
        if (System.getenv("OX_EXPORT_GOLDEN") == "1") {
            file.parentFile.mkdirs()
            file.writeText(generated)
        }
        assertEquals(
            "mobile/test/golden/privacy-gate.json is stale; regenerate with OX_EXPORT_GOLDEN=1",
            generated,
            file.readText(),
        )
    }
}
