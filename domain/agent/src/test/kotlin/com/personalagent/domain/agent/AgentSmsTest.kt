package com.personalagent.domain.agent

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import com.personalagent.core.model.SignalSource
import com.personalagent.domain.lifegraph.IntelligenceRepository
import com.personalagent.domain.privacy.*
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AgentSmsTest {
    private val clock = Clock.fixed(NOW, ZoneOffset.UTC)
    private val entries =
        listOf(
            // Personal memory: real notification evidence (synthetic evidence is rejected there).
            entry(
                "b",
                "Coffee Lab",
                RelationshipState.LAPSED,
                NegativeEventSeverity.HIGH,
                source = SignalSource.TRANSACTION_NOTIFICATION,
            )
        )

    private class OptIns(var consent: SelfMessagingConsent?) : SelfMessagingRepository {
        override fun observe() = MutableStateFlow(consent)

        override suspend fun active() = consent

        override suspend fun optIn(phoneNumber: String) =
            SelfMessagingConsent("c2", phoneNumber, NOW).also { consent = it }

        override suspend fun optOut() {
            consent = null
        }
    }

    private class Phone(var fail: Boolean = false) : SmsSender {
        val texts = mutableListOf<Pair<String, String>>()

        override suspend fun send(to: String, text: String) {
            if (fail) error("no signal")
            texts += to to text
        }
    }

    private class Audit(var fail: Boolean = false) : EgressAuditLog {
        val records = mutableListOf<EgressDecision>()

        override suspend fun record(request: EgressRequest, decision: EgressDecision) {
            if (fail) error("audit down")
            records += decision
        }
    }

    private val optIn = SelfMessagingConsent("c1", "+35799123456", NOW.minusSeconds(60))

    private fun sms(
        store: Store = Store(),
        optIns: OptIns = OptIns(optIn),
        phone: Phone = Phone(),
        audit: Audit = Audit(),
        protocols: Set<EgressProtocol> = setOf(EgressProtocol.SELF_SMS_V1),
    ): AgentSms {
        val conversation =
            AgentConversation(
                store,
                object : IntelligenceRepository {
                    override fun observe() = flowOf(entries)
                },
                clock,
                sample = false,
            )
        return AgentSms(
            conversation,
            store,
            optIns,
            AuditedPrivacyGate(DeterministicPrivacyGate(clock, protocols), audit),
            phone,
            clock,
        )
    }

    private suspend fun proactive(store: Store) =
        AgentConversation(
                store,
                object : IntelligenceRepository {
                    override fun observe() = flowOf(entries)
                },
                clock,
                sample = false,
            )
            .refresh()

    @Test
    fun proactiveMessagesAreTextedOnceTaggedAndAudited() = runBlocking {
        val store = Store()
        proactive(store)
        val phone = Phone()
        val audit = Audit()
        val agent = sms(store, phone = phone, audit = audit)
        assertEquals(3, agent.deliverPending())
        assertEquals(0, agent.deliverPending())
        assertEquals(
            listOf(
                "[OX] It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.",
                "[OX] Your weekly summary: 1 routine I'm following.",
                "[OX] Coffee Lab: lapsed, 0 purchases in the last 30 days.",
            ),
            phone.texts.map { it.second },
        )
        assertTrue(phone.texts.all { it.first == "+35799123456" })
        assertEquals(
            List(3) { EgressDecision.Allow(EgressReason.SELF_MESSAGING_OPT_IN) },
            audit.records,
        )
    }

    @Test
    fun nothingIsTextedWithoutAnActiveOptInOrBeforeIt() = runBlocking {
        val store = Store()
        proactive(store)
        val phone = Phone()
        assertEquals(0, sms(store, OptIns(null), phone).deliverPending())
        // Opting in later never sends history written before the opt-in.
        assertEquals(
            0,
            sms(store, OptIns(optIn.copy(grantedAt = NOW.plusSeconds(1))), phone).deliverPending(),
        )
        // In-app answers are never texted by the proactive path.
        store.append(
            listOf(AgentMessageDraft(AgentRole.AGENT, AgentMessageKind.ANSWER, "In-app answer"))
        )
        sms(store, phone = phone).deliverPending()
        assertTrue(phone.texts.none { "In-app answer" in it.second })
        assertTrue(phone.texts.size == 3)
    }

    @Test
    fun deniedUnauditableOrFailedSendsStopAndRetryLater() = runBlocking {
        val store = Store()
        proactive(store)
        val phone = Phone()
        assertEquals(0, sms(store, phone = phone, protocols = emptySet()).deliverPending())
        assertEquals(0, sms(store, phone = phone, audit = Audit(fail = true)).deliverPending())
        assertTrue(phone.texts.isEmpty())
        phone.fail = true
        assertEquals(0, sms(store, phone = phone).deliverPending())
        assertTrue(store.sent.isEmpty())
        phone.fail = false
        assertEquals(3, sms(store, phone = phone).deliverPending())
    }

    @Test
    fun inboundQuestionsFromTheOptedInNumberAreAnsweredBySms() = runBlocking {
        val store = Store()
        val phone = Phone()
        val agent = sms(store, phone = phone)
        agent.onInbound("+357 99 123456", "How am I doing with Coffee Lab?")
        assertEquals(
            listOf(
                "[OX] Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. " +
                    "Last purchase 35 days ago."
            ),
            phone.texts.map { it.second },
        )
        assertEquals(listOf(AgentRole.USER, AgentRole.AGENT), store.flow.value.map { it.role })
        // Local number form matches; other numbers and our own echoes are ignored.
        agent.onInbound("99123456", "Coffee Lab?")
        assertEquals(2, phone.texts.size)
        agent.onInbound("+35799000000", "Coffee Lab?")
        agent.onInbound("+35799123456", "[OX] Coffee Lab: lapsed.")
        agent.onInbound("+35799123456", "   ")
        assertEquals(2, phone.texts.size)
        assertEquals(4, store.flow.value.size)
    }

    @Test
    fun stopRepliesTurnSmsOffAndNoOptInMeansNoAnswer() = runBlocking {
        val store = Store()
        val optIns = OptIns(optIn)
        val phone = Phone()
        val agent = sms(store, optIns, phone)
        agent.onInbound("+35799123456", " stop ")
        assertNull(optIns.consent)
        agent.onInbound("+35799123456", "Coffee Lab?")
        assertTrue(phone.texts.isEmpty())
        assertTrue(store.flow.value.isEmpty())
    }

    @Test
    fun optingInConfirmsBySmsAndRejectsInvalidNumbers() = runBlocking {
        val store = Store()
        val optIns = OptIns(null)
        val phone = Phone()
        val agent = sms(store, optIns, phone)
        assertFalse(agent.optIn("not a number"))
        assertNull(optIns.consent)
        assertTrue(agent.optIn("+357 99 123456"))
        assertEquals("+35799123456", optIns.consent?.phoneNumber)
        assertEquals(1, phone.texts.size)
        assertTrue(phone.texts.single().second.startsWith("[OX] I'll text you at this number"))
        assertEquals(AgentMessageKind.NOTE, store.flow.value.single().kind)
    }

    @Test
    fun phoneNumbersNormalizeAndMatchConservatively() {
        assertEquals("+35799123456", PhoneNumbers.normalize(" +357 (99) 123-456 "))
        assertEquals("99123456", PhoneNumbers.normalize("99 123 456"))
        assertNull(PhoneNumbers.normalize("call me"))
        assertNull(PhoneNumbers.normalize("123456"))
        assertNull(PhoneNumbers.normalize("+1234567890123456"))
        assertNull(PhoneNumbers.normalize("99123456;DROP"))
        assertTrue(PhoneNumbers.same("+35799123456", "99123456"))
        assertFalse(PhoneNumbers.same("+35799123456", "+35799123457"))
        assertFalse(PhoneNumbers.same("1234567", "+11234567"))
        assertTrue(PhoneNumbers.same("1234567", "1234567"))
    }

    @Test
    fun gateNeverAcceptsTheOptInForAnythingElse() {
        val gate = DeterministicPrivacyGate(clock, EgressProtocol.entries.toSet())
        val consent = optIn.toEgressConsent()
        for (payload in PayloadClass.entries - PayloadClass.AGENT_MESSAGE) {
            val request =
                EgressRequest(
                    EgressPurpose.AGENT_MESSAGE_DELIVERY,
                    DestinationClass.USER_SMS,
                    payload,
                    consent = consent,
                )
            assertTrue("$payload", gate.evaluate(request) is EgressDecision.Deny)
        }
        assertTrue(Duration.between(consent.grantedAt, Instant.MAX) > Duration.ZERO)
    }
}
