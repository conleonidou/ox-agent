package com.personalagent.domain.agent

import com.personalagent.domain.privacy.AuditedPrivacyGate
import com.personalagent.domain.privacy.ConsentScope
import com.personalagent.domain.privacy.DestinationClass
import com.personalagent.domain.privacy.EgressConsent
import com.personalagent.domain.privacy.EgressDecision
import com.personalagent.domain.privacy.EgressPurpose
import com.personalagent.domain.privacy.EgressRequest
import com.personalagent.domain.privacy.PayloadClass
import java.time.Clock
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow

/** The user's active opt-in to receive agent texts at their own number. */
public data class SelfMessagingConsent(
    val id: String,
    val phoneNumber: String,
    val grantedAt: Instant,
) {
    public fun toEgressConsent(): EgressConsent =
        EgressConsent(
            id,
            ConsentScope.SELF_MESSAGING,
            EgressPurpose.AGENT_MESSAGE_DELIVERY,
            DestinationClass.USER_SMS,
            PayloadClass.AGENT_MESSAGE,
            payloadDigest = "",
            campaignId = null,
            grantedAt = grantedAt,
            revokedAt = null,
        )
}

public interface SelfMessagingRepository {
    public fun observe(): Flow<SelfMessagingConsent?>

    public suspend fun active(): SelfMessagingConsent?

    /** Replaces any active opt-in; [phoneNumber] must already be normalized. */
    public suspend fun optIn(phoneNumber: String): SelfMessagingConsent

    public suspend fun optOut()
}

public fun interface SmsSender {
    public suspend fun send(to: String, text: String)
}

public object PhoneNumbers {
    /** Keeps an optional leading + and 7–15 digits; anything else is rejected. */
    public fun normalize(raw: String): String? {
        val trimmed = raw.trim()
        if (!trimmed.matches(Regex("\\+?[0-9 ().-]+"))) return null
        val digits = trimmed.filter(Char::isDigit)
        if (digits.length !in 7..15) return null
        return if (trimmed.startsWith("+")) "+$digits" else digits
    }

    /**
     * Same number with or without a country code: equal digits, or (both 8+ digits) equal last 8.
     * Inbound SMS often carries the international form of a locally typed number.
     */
    public fun same(a: String, b: String): Boolean {
        val x = normalize(a)?.filter(Char::isDigit) ?: return false
        val y = normalize(b)?.filter(Char::isDigit) ?: return false
        return x == y || (x.length >= 8 && y.length >= 8 && x.takeLast(8) == y.takeLast(8))
    }
}

/**
 * Two-way SMS between the agent and the user's own number. Every send passes the audited Privacy
 * Gate with the active opt-in; nothing written before the opt-in, and no in-app answer, is texted.
 */
public class AgentSms(
    private val conversation: AgentConversation,
    private val messages: AgentConversationRepository,
    private val optIns: SelfMessagingRepository,
    private val gate: AuditedPrivacyGate,
    private val sender: SmsSender,
    private val clock: Clock,
) {
    /** Texts nudges and digest lines created since the opt-in. Stops at the first failure. */
    public suspend fun deliverPending(): Int {
        val consent = optIns.active() ?: return 0
        return sendAll(consent, messages.unsent(PROACTIVE, consent.grantedAt))
    }

    /** Opts in and texts a confirmation (also shown in-app), then any already pending messages. */
    public suspend fun optIn(phoneNumber: String): Boolean {
        val normalized = PhoneNumbers.normalize(phoneNumber) ?: return false
        val consent = optIns.optIn(normalized)
        messages.append(
            listOf(
                AgentMessageDraft(
                    AgentRole.AGENT,
                    AgentMessageKind.NOTE,
                    "I'll text you at this number from now on. Reply with a question any time, " +
                        "or STOP to turn texts off.",
                    topic = "sms-opt-in:${consent.id}",
                )
            )
        )
        sendAll(consent, messages.unsent(setOf(AgentMessageKind.NOTE), consent.grantedAt))
        deliverPending()
        return true
    }

    /** Handles an SMS received by this phone. Only the opted-in number is ever answered. */
    public suspend fun onInbound(from: String, body: String) {
        val consent = optIns.active() ?: return
        if (!PhoneNumbers.same(from, consent.phoneNumber)) return
        val text = body.trim()
        if (text.isEmpty() || text.startsWith(TAG.trim())) return // our own echoed message
        if (text.equals(STOP, ignoreCase = true)) {
            optIns.optOut()
            return
        }
        val before = clock.instant()
        conversation.ask(text.take(AgentComposer.MAX_QUESTION))
        sendAll(consent, messages.unsent(setOf(AgentMessageKind.ANSWER), before))
    }

    private suspend fun sendAll(consent: SelfMessagingConsent, pending: List<AgentMessage>): Int {
        var sent = 0
        for (message in pending) {
            if (!send(consent, message)) break
            sent++
        }
        return sent
    }

    private suspend fun send(consent: SelfMessagingConsent, message: AgentMessage): Boolean {
        val request =
            EgressRequest(
                EgressPurpose.AGENT_MESSAGE_DELIVERY,
                DestinationClass.USER_SMS,
                PayloadClass.AGENT_MESSAGE,
                consent = consent.toEgressConsent(),
            )
        if (gate.authorize(request) !is EgressDecision.Allow) return false
        try {
            sender.send(consent.phoneNumber, TAG + message.text)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return false
        }
        messages.markSent(message.id)
        return true
    }

    public companion object {
        /** Prefix on every agent text, so the phone can ignore its own echoed messages. */
        public const val TAG: String = "[OX] "
        public const val STOP: String = "STOP"
        private val PROACTIVE = setOf(AgentMessageKind.NUDGE, AgentMessageKind.DIGEST)
    }
}
