package com.personalagent.platform.genai

import com.personalagent.domain.privacy.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ModelRouterTest {
    private val clock = Clock.fixed(Instant.parse("2026-10-29T10:00:00Z"), ZoneOffset.UTC)
    private val facts = ExplanationFacts("Coffee Lab", "At risk", 1, 3, 8, 20)
    private val enabled =
        DeterministicPrivacyGate(clock, setOf(EgressProtocol.LOCAL_MODEL_EXPLANATION_V1))

    private class Log(val fail: Boolean = false) : EgressAuditLog {
        val records = mutableListOf<Pair<EgressRequest, EgressDecision>>()

        override suspend fun record(request: EgressRequest, decision: EgressDecision) {
            if (fail) error("audit down")
            records += request to decision
        }
    }

    private class Model(val reply: suspend () -> String) : TextModel {
        val prompts = mutableListOf<Pair<String, String>>()

        override suspend fun complete(system: String, user: String): String {
            prompts += system to user
            return reply()
        }
    }

    private fun router(model: TextModel?, gate: PrivacyGate = enabled, log: Log = Log()) =
        ModelRouter(model, AuditedPrivacyGate(gate, log), timeout = 200.milliseconds)

    @Test
    fun validSummaryIsReturnedAndOnlyFactsAreSent() = runBlocking {
        val model = Model { "You bought from Coffee Lab 8 times this year, but not for 20 days." }
        val log = Log()
        assertEquals(
            "You bought from Coffee Lab 8 times this year, but not for 20 days.",
            router(model, log = log).summarize(facts, userInitiated = true),
        )
        val (system, user) = model.prompts.single()
        assertEquals(ModelRouter.SYSTEM_PROMPT, system)
        assertEquals(facts.prompt(), user)
        assertEquals(6, user.lines().size)
        val (request, decision) = log.records.single()
        assertEquals(EgressPurpose.RELATIONSHIP_EXPLANATION, request.purpose)
        assertEquals(DestinationClass.MODEL_PROVIDER, request.destination)
        assertEquals(PayloadClass.EXPLANATION_FACTS, request.payloadClass)
        assertEquals(EgressDecision.Allow(EgressReason.MINIMAL_EXPLANATION_FACTS), decision)
    }

    @Test
    fun answersSendOnlyTheQuestionAndFactsUnderTheirOwnPayloadClass() = runBlocking {
        val model = Model { "You haven't bought there in 20 days." }
        val log = Log()
        assertEquals(
            "You haven't bought there in 20 days.",
            router(model, log = log)
                .answer("  Do I still go there? ${"x".repeat(400)}", facts, true),
        )
        val (system, user) = model.prompts.single()
        assertEquals(ModelRouter.ANSWER_PROMPT, system)
        assertEquals(
            facts.prompt() +
                "\nQuestion: " +
                "Do I still go there? ${"x".repeat(400)}".take(ModelRouter.MAX_QUESTION),
            user,
        )
        assertEquals(PayloadClass.QUESTION_WITH_FACTS, log.records.single().first.payloadClass)
        assertNull(router(model).answer("   ", facts, true))
        assertNull(router(Model { "Usually every 7 days." }).answer("How often?", facts, true))
        assertNull(router(model, DeterministicPrivacyGate(clock)).answer("How often?", facts, true))
    }

    @Test
    fun deniedOrUnauditedRequestsNeverReachTheModel() = runBlocking {
        val model = Model { "Fine." }
        assertNull(router(null).summarize(facts, true))
        assertFalse(router(null).available)
        assertNull(router(model, DeterministicPrivacyGate(clock)).summarize(facts, true))
        assertNull(router(model).summarize(facts, userInitiated = false))
        assertNull(router(model, log = Log(fail = true)).summarize(facts, true))
        assertTrue(model.prompts.isEmpty())
    }

    @Test
    fun backendFailuresFallBackToNoSummary() = runBlocking {
        assertNull(router(Model { error("server down") }).summarize(facts, true))
        assertNull(router(Model { awaitCancellation() }).summarize(facts, true))
        assertNull(router(Model { "Visit https://example.com for deals." }).summarize(facts, true))
        assertNull(router(Model { "You spent 45 euros on 3 visits." }).summarize(facts, true))
    }

    @Test
    fun validatorRejectsInventedNumbersLinksAndLength() {
        assertEquals("A b", ExplanationValidator.accept("  A \n b ", facts))
        assertNull(ExplanationValidator.accept("   ", facts))
        assertNull(ExplanationValidator.accept("x".repeat(401), facts))
        assertNull(ExplanationValidator.accept("Usually every 7 days.", facts))
        assertNull(ExplanationValidator.accept("Email me@example.org", facts))
        assertNull(ExplanationValidator.accept("See coffeelab.com", facts))
        assertNotNull(ExplanationValidator.accept("3 purchases in 90 days, 1 this month.", facts))
    }

    @Test
    fun factsRejectOversizedOrNegativeInput() {
        assertThrows(IllegalArgumentException::class.java) {
            facts.copy(merchantName = "x".repeat(81))
        }
        assertThrows(IllegalArgumentException::class.java) {
            facts.copy(daysSinceLastPurchase = -1)
        }
        assertThrows(IllegalArgumentException::class.java) { facts.copy(state = "") }
    }
}
