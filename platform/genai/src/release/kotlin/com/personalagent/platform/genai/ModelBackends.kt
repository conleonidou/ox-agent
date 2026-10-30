package com.personalagent.platform.genai

import com.personalagent.domain.privacy.DeterministicPrivacyGate
import com.personalagent.domain.privacy.PrivacyGate
import java.time.Clock

/** Release builds have no model backend, no networking and no enabled egress protocol. */
object ModelBackends {
    val model: TextModel? = null

    fun gate(clock: Clock): PrivacyGate = DeterministicPrivacyGate(clock)
}
