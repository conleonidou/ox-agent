package com.personalagent.android

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.personalagent.domain.lifegraph.*
import com.personalagent.domain.offers.*
import com.personalagent.domain.privacy.*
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
)

@HiltViewModel
class IntelligenceViewModel
@Inject
constructor(
    private val repository: IntelligenceRepository,
    private val demo: DemoController,
    private val personalConsents: LeadConsentRepository,
) : ViewModel() {
    private val mutable = MutableStateFlow(IntelligenceUiState())
    val state = mutable.asStateFlow()
    val sampleAvailable = demo.available
    private var job: Job? = null
    private var consentJob: Job? = null

    init {
        showPersonal()
    }

    fun showPersonal() = observe(false)

    fun loadSample() {
        if (sampleAvailable) observe(true)
    }

    fun retry() = observe(state.value.sample)

    private fun observe(sample: Boolean) {
        consentJob?.cancel()
        job?.cancel()
        mutable.value = IntelligenceUiState(sample = sample)
        job =
            viewModelScope.launch {
                try {
                    if (sample) demo.load()
                    combine(
                            (if (sample) demo.repository else repository).observe(),
                            (if (sample) demo.consents else personalConsents).observe(),
                        ) { entries, consents ->
                            entries to consents
                        }
                        .collect { (entries, consents) ->
                            mutable.update {
                                it.copy(
                                    loading = false,
                                    sample = sample,
                                    entries = entries,
                                    consents = consents,
                                    error = null,
                                )
                            }
                        }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    mutable.value =
                        IntelligenceUiState(
                            loading = false,
                            sample = sample,
                            error = "Could not load local relationships. Try again.",
                        )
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
