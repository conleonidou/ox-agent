package com.personalagent.android

import com.personalagent.domain.lifegraph.IntelligenceRepository
import javax.inject.Inject
import kotlinx.coroutines.flow.flowOf

class DemoController @Inject constructor() {
    val consents: com.personalagent.domain.privacy.LeadConsentRepository
        get() = error("Sample unavailable")

    val conversation: com.personalagent.domain.agent.AgentConversation
        get() = error("Sample unavailable")

    val notifications: com.personalagent.domain.agent.AgentNotifications? = null

    val available = false
    val repository =
        object : IntelligenceRepository {
            override fun observe() =
                flowOf(emptyList<com.personalagent.domain.lifegraph.IntelligenceEntry>())
        }

    suspend fun load(): Unit = error("Sample unavailable in release builds")
}
