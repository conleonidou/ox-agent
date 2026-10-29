package com.personalagent.platform.genai

import com.personalagent.domain.privacy.AuditedPrivacyGate
import com.personalagent.domain.privacy.DestinationClass
import com.personalagent.domain.privacy.EgressDecision
import com.personalagent.domain.privacy.EgressPurpose
import com.personalagent.domain.privacy.EgressRequest
import com.personalagent.domain.privacy.PayloadClass
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The only payload a model may receive: facts already shown on the relationship detail screen. No
 * raw notification text, amounts, timestamps, purchase history or other merchants.
 */
data class ExplanationFacts(
    val merchantName: String,
    val state: String,
    val purchases30d: Int,
    val purchases90d: Int,
    val purchases365d: Int,
    val daysSinceLastPurchase: Long,
) {
    init {
        require(merchantName.isNotBlank() && merchantName.length <= 80)
        require(state.isNotBlank() && state.length <= 40)
        require(purchases30d >= 0 && purchases90d >= 0 && purchases365d >= 0)
        require(daysSinceLastPurchase >= 0)
    }

    /** Every number in [prompt], including the window lengths it names. */
    internal val numbers: Set<Long>
        get() =
            setOf(
                30,
                90,
                365,
                purchases30d.toLong(),
                purchases90d.toLong(),
                purchases365d.toLong(),
                daysSinceLastPurchase,
            )

    internal fun prompt(): String =
        listOf(
                "Merchant: $merchantName",
                "Relationship state: $state",
                "Purchases in the last 30 days: $purchases30d",
                "Purchases in the last 90 days: $purchases90d",
                "Purchases in the last 365 days: $purchases365d",
                "Days since the last observed purchase: $daysSinceLastPurchase",
            )
            .joinToString("\n")
}

/** A text model backend. It receives only [ExplanationFacts] prompts and must not retain them. */
fun interface TextModel {
    suspend fun complete(system: String, user: String): String
}

/**
 * Advisory model access (guardrail 12). The deterministic explanation stays authoritative: this
 * returns an extra summary or null, never a replacement. The Privacy Gate is asked (and audited)
 * before any call; denial, audit failure, timeout, backend failure or invalid output yield null.
 */
class ModelRouter(
    private val model: TextModel?,
    private val gate: AuditedPrivacyGate,
    private val timeout: Duration = 20.seconds,
) {
    val available: Boolean
        get() = model != null

    suspend fun summarize(facts: ExplanationFacts, userInitiated: Boolean): String? {
        val model = model ?: return null
        val request =
            EgressRequest(
                EgressPurpose.RELATIONSHIP_EXPLANATION,
                DestinationClass.MODEL_PROVIDER,
                PayloadClass.EXPLANATION_FACTS,
                userInitiated = userInitiated,
            )
        if (gate.authorize(request) !is EgressDecision.Allow) return null
        val raw =
            try {
                withTimeoutOrNull(timeout) { model.complete(SYSTEM_PROMPT, facts.prompt()) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        return raw?.let { ExplanationValidator.accept(it, facts) }
    }

    companion object {
        internal const val SYSTEM_PROMPT =
            "Rewrite the facts about one shopping relationship as one or two short, plain " +
                "sentences for the person they describe. Use only the facts given. Do not add " +
                "numbers, dates, amounts, places, advice or offers. Do not claim the person " +
                "visited anywhere; purchases alone do not prove a visit."
    }
}

/** Deterministic acceptance of model output; anything doubtful is discarded. */
object ExplanationValidator {
    const val MAX_CHARS: Int = 400
    private val LINK = Regex("(?i)https?://|www\\.|@|\\.(?:com|net|org|io)\\b")
    private val NUMBER = Regex("\\d+")

    fun accept(text: String, facts: ExplanationFacts): String? {
        val normalized = text.trim().replace(Regex("\\s+"), " ")
        if (normalized.isEmpty() || normalized.length > MAX_CHARS) return null
        if (LINK.containsMatchIn(normalized)) return null
        val allowed = facts.numbers
        val invented =
            NUMBER.findAll(normalized).any { m ->
                m.value.toLongOrNull()?.let(allowed::contains) != true
            }
        return if (invented) null else normalized
    }
}
