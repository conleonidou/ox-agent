package com.personalagent.domain.privacy

import com.personalagent.domain.privacy.DestinationClass.*
import com.personalagent.domain.privacy.EgressDecision.*
import com.personalagent.domain.privacy.EgressPurpose.*
import com.personalagent.domain.privacy.EgressReason.*
import com.personalagent.domain.privacy.PayloadClass.*
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.*
import org.junit.Test

private val MODEL_PAYLOADS = setOf(EXPLANATION_FACTS, QUESTION_WITH_FACTS)

class PrivacyGateTest {
    private val now = Instant.parse("2026-10-29T10:00:00Z")
    private val clock = Clock.fixed(now, ZoneOffset.UTC)
    private val production = DeterministicPrivacyGate(clock)
    // Test-only: proves protocol semantics. Production enables no protocol.
    private val allProtocols = DeterministicPrivacyGate(clock, EgressProtocol.entries.toSet())
    private val digest = "a".repeat(64)
    private val restricted = PayloadClass.entries.filter { it.restricted }
    private val remote = DestinationClass.entries - LOCAL_ONLY

    private fun requests(): List<EgressRequest> =
        EgressPurpose.entries.flatMap { purpose ->
            DestinationClass.entries.flatMap { destination ->
                PayloadClass.entries.flatMap { payload ->
                    listOf(null, "campaign-1").flatMap { campaign ->
                        listOf(false, true).map { user ->
                            EgressRequest(purpose, destination, payload, campaign, user, digest)
                        }
                    }
                }
            }
        }

    private fun exactConsent(
        purpose: EgressPurpose = MERCHANT_DELIVERY,
        destination: DestinationClass = MERCHANT,
        payload: PayloadClass = REVIEWED_SUMMARY,
        campaign: String? = null,
        grantedAt: Instant = now.minusSeconds(60),
    ) =
        EgressConsent(
            "receipt",
            ConsentScope.EXACT_DELIVERY,
            purpose,
            destination,
            payload,
            digest,
            campaign,
            grantedAt,
            null,
        )

    private fun delivery(consent: EgressConsent?, user: Boolean = true, campaign: String? = null) =
        EgressRequest(
            MERCHANT_DELIVERY,
            MERCHANT,
            REVIEWED_SUMMARY,
            campaign,
            user,
            digest,
            consent,
        )

    @Test
    fun productionGateAllowsOnlyLocalPreviewAndNeverAsks() {
        for (request in requests()) {
            val decision = production.evaluate(request)
            if (request.destination == LOCAL_ONLY && request.purpose == LOCAL_PREVIEW) {
                assertEquals(request.toString(), Allow(LOCAL_ONLY_PROCESSING), decision)
            } else {
                assertTrue(request.toString(), decision is Deny)
            }
        }
    }

    @Test
    fun everyCombinationIsAllowedOnlyByAnExplicitRuleEvenWithAllProtocolsEnabled() {
        for (request in requests()) {
            val decision = allProtocols.evaluate(request)
            val c = request.campaignId != null
            val expectAllow =
                when (Triple(request.purpose, request.destination, request.payloadClass)) {
                    Triple(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, ANONYMOUS_CAMPAIGN_RESULT) -> c
                    Triple(OFFER_ACTIVATION, CAMPAIGN_SERVICE, OFFER_ACTIVATION_TOKEN),
                    Triple(OFFER_ACTIVATION, MERCHANT, OFFER_ACTIVATION_TOKEN) ->
                        c && request.userInitiated
                    Triple(
                        EgressPurpose.ANALYTICS,
                        DestinationClass.ANALYTICS,
                        PRIVACY_SAFE_METRIC,
                    ) -> !c
                    Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, EXPLANATION_FACTS),
                    Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, QUESTION_WITH_FACTS) ->
                        !c && request.userInitiated
                    else -> request.destination == LOCAL_ONLY && request.purpose == LOCAL_PREVIEW
                }
            val expectAsk =
                request.purpose == MERCHANT_DELIVERY &&
                    request.destination == MERCHANT &&
                    request.payloadClass == REVIEWED_SUMMARY &&
                    request.userInitiated
            when {
                expectAllow -> assertTrue(request.toString(), decision is Allow)
                expectAsk ->
                    assertEquals(request.toString(), AskUser(EXACT_CONSENT_REQUIRED), decision)
                else -> assertTrue(request.toString(), decision is Deny)
            }
        }
    }

    @Test
    fun restrictedPayloadsNeverLeaveTheDeviceRegardlessOfUserActionConsentOrProtocol() {
        for (payload in restricted) {
            for (destination in remote) {
                for (purpose in EgressPurpose.entries) {
                    for (user in listOf(false, true)) {
                        val consent = exactConsent(purpose, destination, payload, "campaign-1")
                        val request =
                            EgressRequest(
                                purpose,
                                destination,
                                payload,
                                "campaign-1",
                                user,
                                digest,
                                consent,
                            )
                        for (gate in listOf(production, allProtocols)) {
                            assertEquals(
                                Deny(RESTRICTED_PAYLOAD_LOCAL_ONLY),
                                gate.evaluate(request),
                            )
                        }
                    }
                }
            }
            assertEquals(
                Allow(LOCAL_ONLY_PROCESSING),
                allProtocols.evaluate(EgressRequest(LOCAL_PREVIEW, LOCAL_ONLY, payload)),
            )
        }
    }

    @Test
    fun namedRestrictedCasesDeny() {
        val cases =
            listOf(
                EgressRequest(MERCHANT_DELIVERY, MERCHANT, RAW_NOTIFICATION, userInitiated = true),
                EgressRequest(
                    EgressPurpose.ANALYTICS,
                    DestinationClass.ANALYTICS,
                    RAW_NOTIFICATION,
                ),
                EgressRequest(MERCHANT_DELIVERY, MERCHANT, RAW_LOCATION_HISTORY),
                EgressRequest(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, LIFE_GRAPH_HISTORY, "c"),
                EgressRequest(
                    MERCHANT_DELIVERY,
                    MERCHANT,
                    LIFE_GRAPH_HISTORY,
                    userInitiated = true,
                ),
                EgressRequest(MERCHANT_DELIVERY, MERCHANT, MERCHANT_RELATIONSHIP_HISTORY),
                EgressRequest(MODEL_TOOL_ACTION, MODEL_PROVIDER, PERSONAL_TIMELINE),
                EgressRequest(
                    EgressPurpose.ANALYTICS,
                    DestinationClass.ANALYTICS,
                    PERSONAL_EMBEDDINGS,
                ),
            )
        for (request in cases) {
            assertEquals(Deny(RESTRICTED_PAYLOAD_LOCAL_ONLY), allProtocols.evaluate(request))
        }
    }

    @Test
    fun localDestinationRequiresLocalPreviewPurpose() {
        for (purpose in EgressPurpose.entries - LOCAL_PREVIEW) {
            for (payload in PayloadClass.entries) {
                assertEquals(
                    Deny(LOCAL_PURPOSE_MISMATCH),
                    allProtocols.evaluate(EgressRequest(purpose, LOCAL_ONLY, payload)),
                )
            }
        }
    }

    @Test
    fun productionDeniesSupportedCombinationsBecauseNoProtocolIsEnabled() {
        val supported =
            listOf(
                EgressRequest(
                    CAMPAIGN_ELIGIBILITY,
                    CAMPAIGN_SERVICE,
                    ANONYMOUS_CAMPAIGN_RESULT,
                    "c",
                ),
                EgressRequest(OFFER_ACTIVATION, MERCHANT, OFFER_ACTIVATION_TOKEN, "c", true),
                EgressRequest(
                    EgressPurpose.ANALYTICS,
                    DestinationClass.ANALYTICS,
                    PRIVACY_SAFE_METRIC,
                ),
                delivery(exactConsent()),
            )
        for (request in supported) {
            assertEquals(Deny(PROTOCOL_NOT_ENABLED), production.evaluate(request))
        }
        val onlyMetrics =
            DeterministicPrivacyGate(clock, setOf(EgressProtocol.PRIVACY_SAFE_METRIC_V1))
        assertEquals(Deny(PROTOCOL_NOT_ENABLED), onlyMetrics.evaluate(delivery(exactConsent())))
        assertEquals(Allow(CLASSIFIED_SAFE_METRIC), onlyMetrics.evaluate(supported[2]))
    }

    @Test
    fun campaignAndUserActionConstraints() {
        assertEquals(
            Deny(CAMPAIGN_REQUIRED),
            allProtocols.evaluate(
                EgressRequest(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, ANONYMOUS_CAMPAIGN_RESULT)
            ),
        )
        assertEquals(
            Allow(SUPPORTED_ANONYMOUS_PROTOCOL),
            allProtocols.evaluate(
                EgressRequest(
                    CAMPAIGN_ELIGIBILITY,
                    CAMPAIGN_SERVICE,
                    ANONYMOUS_CAMPAIGN_RESULT,
                    "c",
                )
            ),
        )
        assertEquals(
            Deny(USER_ACTION_REQUIRED),
            allProtocols.evaluate(
                EgressRequest(OFFER_ACTIVATION, CAMPAIGN_SERVICE, OFFER_ACTIVATION_TOKEN, "c")
            ),
        )
        assertEquals(
            Deny(CAMPAIGN_REQUIRED),
            allProtocols.evaluate(
                EgressRequest(
                    OFFER_ACTIVATION,
                    CAMPAIGN_SERVICE,
                    OFFER_ACTIVATION_TOKEN,
                    userInitiated = true,
                )
            ),
        )
        assertEquals(
            Allow(USER_INITIATED_ACTIVATION),
            allProtocols.evaluate(
                EgressRequest(OFFER_ACTIVATION, MERCHANT, OFFER_ACTIVATION_TOKEN, "c", true)
            ),
        )
        assertEquals(
            Deny(CAMPAIGN_NOT_PERMITTED),
            allProtocols.evaluate(
                EgressRequest(
                    EgressPurpose.ANALYTICS,
                    DestinationClass.ANALYTICS,
                    PRIVACY_SAFE_METRIC,
                    "c",
                )
            ),
        )
        // A token is not a campaign result: matching locally never upgrades a payload class.
        assertEquals(
            Deny(UNSUPPORTED_COMBINATION),
            allProtocols.evaluate(
                EgressRequest(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, OFFER_ACTIVATION_TOKEN, "c")
            ),
        )
        for (bad in listOf("", " c", "-c", "c/../x", "c?q=1", "x".repeat(129), "c\n")) {
            assertEquals(
                Deny(INVALID_CAMPAIGN_ID),
                allProtocols.evaluate(
                    EgressRequest(
                        CAMPAIGN_ELIGIBILITY,
                        CAMPAIGN_SERVICE,
                        ANONYMOUS_CAMPAIGN_RESULT,
                        bad,
                    )
                ),
            )
        }
    }

    @Test
    fun modelProvidersAndToolActionsAreDisabled() {
        for (payload in PayloadClass.entries.filterNot { it.restricted }) {
            for (purpose in EgressPurpose.entries) {
                if (purpose == RELATIONSHIP_EXPLANATION && payload in MODEL_PAYLOADS) continue
                assertEquals(
                    Deny(MODEL_PROVIDER_EGRESS_DISABLED),
                    allProtocols.evaluate(
                        EgressRequest(purpose, MODEL_PROVIDER, payload, userInitiated = true)
                    ),
                )
            }
            for (destination in remote) {
                assertEquals(
                    Deny(MODEL_PROVIDER_EGRESS_DISABLED),
                    allProtocols.evaluate(EgressRequest(MODEL_TOOL_ACTION, destination, payload)),
                )
            }
        }
    }

    @Test
    fun modelExplanationAllowsOnlyMinimalFactsOnUserAction() {
        val explain = EgressRequest(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, EXPLANATION_FACTS)
        val debug =
            DeterministicPrivacyGate(clock, setOf(EgressProtocol.LOCAL_MODEL_EXPLANATION_V1))
        assertEquals(
            Allow(MINIMAL_EXPLANATION_FACTS),
            debug.evaluate(explain.copy(userInitiated = true)),
        )
        assertEquals(Deny(USER_ACTION_REQUIRED), debug.evaluate(explain))
        assertEquals(
            Allow(MINIMAL_EXPLANATION_FACTS),
            debug.evaluate(explain.copy(payloadClass = QUESTION_WITH_FACTS, userInitiated = true)),
        )
        assertEquals(
            Deny(CAMPAIGN_NOT_PERMITTED),
            debug.evaluate(explain.copy(userInitiated = true, campaignId = "c")),
        )
        assertEquals(
            Deny(PROTOCOL_NOT_ENABLED),
            production.evaluate(explain.copy(userInitiated = true)),
        )
        // Enabling explanation never opens any other destination or payload.
        for (request in requests()) {
            val expected =
                request.purpose == RELATIONSHIP_EXPLANATION &&
                    request.destination == MODEL_PROVIDER &&
                    request.payloadClass in MODEL_PAYLOADS &&
                    request.userInitiated &&
                    request.campaignId == null
            val local = request.destination == LOCAL_ONLY && request.purpose == LOCAL_PREVIEW
            assertEquals(request.toString(), expected || local, debug.evaluate(request) is Allow)
        }
        for (payload in restricted) {
            assertEquals(
                Deny(RESTRICTED_PAYLOAD_LOCAL_ONLY),
                debug.evaluate(
                    EgressRequest(
                        RELATIONSHIP_EXPLANATION,
                        MODEL_PROVIDER,
                        payload,
                        userInitiated = true,
                    )
                ),
            )
        }
        assertEquals(
            Deny(UNSUPPORTED_COMBINATION),
            debug.evaluate(
                EgressRequest(
                    RELATIONSHIP_EXPLANATION,
                    MERCHANT,
                    EXPLANATION_FACTS,
                    userInitiated = true,
                )
            ),
        )
    }

    @Test
    fun reviewedSummaryDeliveryRequiresFreshExactUserConsent() {
        assertEquals(Allow(EXACT_USER_CONSENT), allProtocols.evaluate(delivery(exactConsent())))
        assertEquals(AskUser(EXACT_CONSENT_REQUIRED), allProtocols.evaluate(delivery(null)))
        assertEquals(
            Deny(USER_ACTION_REQUIRED),
            allProtocols.evaluate(delivery(exactConsent(), user = false)),
        )
        assertEquals(
            Deny(INVALID_PAYLOAD_DIGEST),
            allProtocols.evaluate(delivery(exactConsent()).copy(payloadDigest = null)),
        )
        assertEquals(
            Deny(INVALID_PAYLOAD_DIGEST),
            allProtocols.evaluate(delivery(exactConsent()).copy(payloadDigest = "A".repeat(64))),
        )
        assertEquals(
            Deny(CONSENT_REVOKED),
            allProtocols.evaluate(delivery(exactConsent().copy(revokedAt = now))),
        )
        val mismatched =
            listOf(
                exactConsent().copy(payloadDigest = "b".repeat(64)),
                exactConsent(campaign = "other"),
                exactConsent(destination = CAMPAIGN_SERVICE),
                exactConsent(purpose = OFFER_ACTIVATION),
                exactConsent(payload = PRIVACY_SAFE_METRIC),
            )
        for (consent in mismatched) {
            assertEquals(Deny(CONSENT_MISMATCH), allProtocols.evaluate(delivery(consent)))
        }
        assertEquals(
            Deny(CONSENT_MISMATCH),
            allProtocols.evaluate(delivery(exactConsent(), campaign = "campaign-1")),
        )
        val maxAge = DeterministicPrivacyGate.DEFAULT_MAX_CONSENT_AGE
        assertEquals(
            Allow(EXACT_USER_CONSENT),
            allProtocols.evaluate(delivery(exactConsent(grantedAt = now.minus(maxAge)))),
        )
        assertEquals(
            AskUser(CONSENT_STALE),
            allProtocols.evaluate(
                delivery(exactConsent(grantedAt = now.minus(maxAge).minusMillis(1)))
            ),
        )
        assertEquals(
            AskUser(CONSENT_STALE),
            allProtocols.evaluate(delivery(exactConsent(grantedAt = now.plusSeconds(1)))),
        )
        val strict = DeterministicPrivacyGate(clock, EgressProtocol.entries.toSet(), Duration.ZERO)
        assertEquals(AskUser(CONSENT_STALE), strict.evaluate(delivery(exactConsent())))
    }

    @Test
    fun localPreviewReceiptNeverAuthorizesDelivery() {
        val review = LeadReview("merchant", "partner", "Partner", "Offers", "Summary", false)
        val receipt =
            LeadConsent(
                "local-consent:x",
                review.merchantId,
                review.recipientId,
                review.recipientName,
                review.purpose,
                review.summary,
                review.hash(),
                now,
                null,
                false,
            )
        val request =
            EgressRequest(
                MERCHANT_DELIVERY,
                MERCHANT,
                REVIEWED_SUMMARY,
                userInitiated = true,
                payloadDigest = review.hash(),
                consent = receipt.toEgressConsent(),
            )
        assertEquals(Deny(LOCAL_PREVIEW_CONSENT_NOT_DELIVERY), allProtocols.evaluate(request))
        assertEquals(Deny(PROTOCOL_NOT_ENABLED), production.evaluate(request))
        assertEquals(
            Allow(LOCAL_ONLY_PROCESSING),
            production.evaluate(LeadPrivacyGate.localPreviewRequest(review)),
        )
    }

    @Test
    fun consentForOnePurposeNeverWidensOtherDecisions() {
        fun rank(d: EgressDecision) =
            when (d) {
                is Deny -> 0
                is AskUser -> 1
                is Allow -> 2
            }
        val foreign =
            listOf(
                exactConsent(),
                selfConsent(),
                exactConsent().copy(scope = ConsentScope.LOCAL_PREVIEW),
            )
        for (request in requests()) {
            for (consent in foreign) {
                if (request.purpose == consent.purpose) continue
                val without = allProtocols.evaluate(request)
                val with = allProtocols.evaluate(request.copy(consent = consent))
                assertTrue("$request $consent", rank(with) <= rank(without))
                // Purposes that never read consent are unaffected by it entirely.
                if (request.purpose !in setOf(AGENT_MESSAGE_DELIVERY, MERCHANT_DELIVERY)) {
                    assertEquals(request.toString(), without, with)
                }
            }
        }
    }

    private fun selfConsent(
        scope: ConsentScope = ConsentScope.SELF_MESSAGING,
        grantedAt: Instant = now.minus(Duration.ofDays(30)),
    ) =
        EgressConsent(
            "sms-receipt",
            scope,
            AGENT_MESSAGE_DELIVERY,
            USER_SMS,
            AGENT_MESSAGE,
            "",
            null,
            grantedAt,
            null,
        )

    @Test
    fun selfMessagingRequiresAnActiveOptInForExactlyThisChannel() {
        val sms = DeterministicPrivacyGate(clock, setOf(EgressProtocol.SELF_SMS_V1))
        val send =
            EgressRequest(AGENT_MESSAGE_DELIVERY, USER_SMS, AGENT_MESSAGE, consent = selfConsent())
        // A standing opt-in: no user action or freshness window, since messages are proactive.
        assertEquals(Allow(SELF_MESSAGING_OPT_IN), sms.evaluate(send))
        assertEquals(Deny(PROTOCOL_NOT_ENABLED), production.evaluate(send))
        assertEquals(Deny(OPT_IN_REQUIRED), sms.evaluate(send.copy(consent = null)))
        assertEquals(Deny(CAMPAIGN_NOT_PERMITTED), sms.evaluate(send.copy(campaignId = "c")))
        assertEquals(
            Deny(CONSENT_REVOKED),
            sms.evaluate(send.copy(consent = selfConsent().copy(revokedAt = now))),
        )
        assertEquals(
            Deny(CONSENT_MISMATCH),
            sms.evaluate(send.copy(consent = selfConsent(grantedAt = now.plusSeconds(1)))),
        )
        for (other in listOf(ConsentScope.LOCAL_PREVIEW, ConsentScope.EXACT_DELIVERY)) {
            assertEquals(
                Deny(CONSENT_MISMATCH),
                sms.evaluate(send.copy(consent = selfConsent(other))),
            )
        }
        assertEquals(
            Deny(CONSENT_MISMATCH),
            sms.evaluate(send.copy(consent = selfConsent().copy(payloadClass = EXPLANATION_FACTS))),
        )
        // The opt-in never carries other payloads or destinations.
        for (payload in PayloadClass.entries - AGENT_MESSAGE) {
            val decision = sms.evaluate(send.copy(payloadClass = payload))
            assertTrue("$payload", decision is Deny)
        }
        for (destination in DestinationClass.entries - USER_SMS - LOCAL_ONLY) {
            assertTrue("$destination", sms.evaluate(send.copy(destination = destination)) is Deny)
        }
        // A self-messaging opt-in cannot authorize merchant delivery of a reviewed summary.
        val merchant =
            delivery(
                selfConsent()
                    .copy(
                        purpose = MERCHANT_DELIVERY,
                        destination = MERCHANT,
                        payloadClass = REVIEWED_SUMMARY,
                        payloadDigest = digest,
                    )
            )
        assertTrue(allProtocols.evaluate(merchant) is Deny)
    }

    @Test
    fun untrustedProposalsFailClosed() {
        assertEquals(
            Deny(UNKNOWN_PURPOSE),
            allProtocols.evaluateProposal(
                EgressProposal("SEND_EVERYTHING", "MERCHANT", "REVIEWED_SUMMARY")
            ),
        )
        assertEquals(
            Deny(UNKNOWN_PURPOSE),
            allProtocols.evaluateProposal(
                EgressProposal("analytics", "ANALYTICS", "PRIVACY_SAFE_METRIC")
            ),
        )
        assertEquals(
            Deny(UNKNOWN_DESTINATION),
            allProtocols.evaluateProposal(
                EgressProposal("ANALYTICS", "https://x.example", "PRIVACY_SAFE_METRIC")
            ),
        )
        assertEquals(
            Deny(UNKNOWN_PAYLOAD),
            allProtocols.evaluateProposal(EgressProposal("ANALYTICS", "ANALYTICS", "EVERYTHING")),
        )
        // Proposals cannot claim user initiation or attach consent.
        assertEquals(
            Deny(USER_ACTION_REQUIRED),
            allProtocols.evaluateProposal(
                EgressProposal("OFFER_ACTIVATION", "MERCHANT", "OFFER_ACTIVATION_TOKEN", "c")
            ),
        )
        assertEquals(
            Deny(RESTRICTED_PAYLOAD_LOCAL_ONLY),
            allProtocols.evaluateProposal(
                EgressProposal("MERCHANT_DELIVERY", "MERCHANT", "LIFE_GRAPH_HISTORY")
            ),
        )
    }

    @Test
    fun consentFreshnessCannotBeWidenedPastTheDefault() {
        assertThrows(IllegalArgumentException::class.java) {
            DeterministicPrivacyGate(clock, maxConsentAge = Duration.ofDays(1))
        }
        assertThrows(IllegalArgumentException::class.java) {
            DeterministicPrivacyGate(clock, maxConsentAge = Duration.ofSeconds(-1))
        }
    }
}
