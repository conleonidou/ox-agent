package com.personalagent.android

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.personalagent.domain.agent.AgentConversation
import com.personalagent.domain.agent.AgentMessage
import com.personalagent.domain.agent.AgentNotifications
import com.personalagent.domain.lifegraph.*
import com.personalagent.domain.offers.*
import com.personalagent.domain.privacy.*
import com.personalagent.platform.genai.ExplanationFacts
import com.personalagent.platform.genai.ModelRouter
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

data class IntelligenceUiState(
    val loading: Boolean = true,
    val sample: Boolean = false,
    val entries: List<IntelligenceEntry> = emptyList(),
    val error: String? = null,
    val consents: List<LeadConsent> = emptyList(),
    val consentBusy: Boolean = false,
    val consentMessage: String? = null,
    /** Advisory model summaries keyed by [summaryKey]; recomputed relationships get new keys. */
    val modelSummaries: Map<String, String> = emptyMap(),
    val messages: List<AgentMessage> = emptyList(),
    val agentBusy: Boolean = false,
    val notificationsOn: Boolean = false,
    val notificationsMessage: String? = null,
)

fun summaryKey(entry: IntelligenceEntry): String =
    "${entry.relationship.id}@${entry.relationship.updatedAt}"

fun IntelligenceEntry.explanationFacts(): ExplanationFacts {
    val r = relationship
    return ExplanationFacts(
        merchant.displayName.take(80),
        com.personalagent.core.ui.stateLabel(r.state),
        r.features.eventCount30d,
        r.features.eventCount90d,
        r.features.eventCount365d,
        java.time.Duration.between(r.lastSeenAt, r.updatedAt).toDays(),
    )
}

@HiltViewModel
class IntelligenceViewModel
@Inject
constructor(
    private val repository: IntelligenceRepository,
    private val demo: DemoController,
    private val personalConsents: LeadConsentRepository,
    private val models: ModelRouter,
    private val personalAgent: AgentConversation,
    private val personalNotifications: AgentNotifications,
    private val notificationPrefs: AgentNotificationPrefs,
    private val clock: java.time.Clock,
) : ViewModel() {
    private val mutable = MutableStateFlow(IntelligenceUiState())
    val state = mutable.asStateFlow()
    val sampleAvailable = demo.available
    private var job: Job? = null
    private var consentJob: Job? = null
    private val requestedSummaries = mutableSetOf<String>()

    init {
        mutable.update { it.copy(notificationsOn = notificationPrefs.enabledSince() != null) }
        showPersonal()
    }

    fun showPersonal() = observe(false)

    fun loadSample() {
        if (sampleAvailable) observe(true)
    }

    fun retry() = observe(state.value.sample)

    /** Called when the user opens a relationship; at most one model request per evaluation. */
    fun requestSummary(entry: IntelligenceEntry) {
        if (!models.available) return
        val key = summaryKey(entry)
        if (!requestedSummaries.add(key)) return
        viewModelScope.launch {
            val summary = models.summarize(entry.explanationFacts(), userInitiated = true)
            if (summary != null) {
                mutable.update { it.copy(modelSummaries = it.modelSummaries + (key to summary)) }
            }
        }
    }

    private fun agent() = if (state.value.sample) demo.conversation else personalAgent

    private fun notifications() =
        if (state.value.sample) demo.notifications else personalNotifications

    /** Called after the notification permission is granted (or not needed). */
    fun enableNotifications() {
        notificationPrefs.enable(clock.instant())
        mutable.update {
            it.copy(
                notificationsOn = true,
                notificationsMessage = "On. OX Agent will message you in your notifications.",
            )
        }
        viewModelScope.launch {
            try {
                agent().refresh()
                notifications()?.welcome()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                mutable.update {
                    it.copy(
                        notificationsMessage =
                            "Turned on, but the first message could not be shown."
                    )
                }
            }
        }
    }

    fun disableNotifications() {
        notificationPrefs.disable()
        mutable.update {
            it.copy(notificationsOn = false, notificationsMessage = "Agent notifications are off.")
        }
    }

    fun notificationsUnavailable(reason: String) {
        mutable.update { it.copy(notificationsMessage = reason) }
    }

    /** Called when the conversation opens: appends any nudge or digest that is due. */
    fun refreshAgent() {
        if (state.value.loading) return
        viewModelScope.launch {
            try {
                agent().refresh()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Proactive messages are best-effort; the next refresh retries.
            }
        }
    }

    fun ask(question: String) {
        if (state.value.agentBusy || question.isBlank()) return
        val agent = agent()
        mutable.update { it.copy(agentBusy = true) }
        viewModelScope.launch {
            try {
                agent.ask(question)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // The question stays visible; a failed answer is simply not appended.
            } finally {
                mutable.update { it.copy(agentBusy = false) }
            }
        }
    }

    private fun observe(sample: Boolean) {
        consentJob?.cancel()
        job?.cancel()
        requestedSummaries.clear()
        mutable.update {
            IntelligenceUiState(
                sample = sample,
                notificationsOn = it.notificationsOn,
                notificationsMessage = it.notificationsMessage,
            )
        }
        job =
            viewModelScope.launch {
                try {
                    if (sample) demo.load()
                    combine(
                            (if (sample) demo.repository else repository).observe(),
                            (if (sample) demo.consents else personalConsents).observe(),
                            (if (sample) demo.conversation else personalAgent).observe(),
                        ) { entries, consents, messages ->
                            Triple(entries, consents, messages)
                        }
                        .collect { (entries, consents, messages) ->
                            mutable.update {
                                it.copy(
                                    loading = false,
                                    sample = sample,
                                    entries = entries,
                                    consents = consents,
                                    messages = messages,
                                    error = null,
                                )
                            }
                        }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutable.update {
                        IntelligenceUiState(
                            loading = false,
                            sample = sample,
                            error = "Could not load local relationships. Try again.",
                            notificationsOn = it.notificationsOn,
                            notificationsMessage = it.notificationsMessage,
                        )
                    }
                }
            }
    }

    fun optIn(merchantId: String, summary: String, hash: String) {
        if (state.value.consentBusy) return
        val sample = state.value.sample
        val match =
            state.value.entries.find { it.merchant.id == merchantId }?.let { leadMatch(it, sample) }
                ?: return
        val p = match.partner
        mutable.update { it.copy(consentBusy = true, consentMessage = null) }
        consentJob =
            viewModelScope.launch {
                try {
                    val review =
                        LeadReview(p.merchantId, p.id, p.displayName, p.purpose, summary, sample)
                    withContext(Dispatchers.IO) {
                        (if (sample) demo.consents else personalConsents).optIn(review, hash)
                    }
                    mutable.update {
                        it.copy(
                            consentBusy = false,
                            consentMessage =
                                "Your reviewed opt-in is stored locally. Nothing was sent.",
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutable.update {
                        it.copy(
                            consentBusy = false,
                            consentMessage =
                                "Could not save opt-in. Review the summary and try again.",
                        )
                    }
                }
            }
    }

    fun withdraw(id: String) {
        if (state.value.consentBusy || state.value.consents.none { it.id == id }) return
        val sample = state.value.sample
        mutable.update { it.copy(consentBusy = true, consentMessage = null) }
        consentJob =
            viewModelScope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        (if (sample) demo.consents else personalConsents).withdraw(id)
                    }
                    mutable.update {
                        it.copy(
                            consentBusy = false,
                            consentMessage = "Opt-in withdrawn. The stored summary was removed.",
                        )
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutable.update {
                        it.copy(
                            consentBusy = false,
                            consentMessage = "Could not withdraw opt-in. Try again.",
                        )
                    }
                }
            }
    }
}

fun leadMatch(entry: IntelligenceEntry, sample: Boolean): MerchantLeadMatch? =
    if (sample)
        MerchantLeadMatcher.match(
            entry,
            MerchantPartner(
                "demo-coffee-lab",
                "merchant-01",
                "Coffee Lab",
                "Relevant coffee offers",
                true,
            ),
            true,
        )
    else null
