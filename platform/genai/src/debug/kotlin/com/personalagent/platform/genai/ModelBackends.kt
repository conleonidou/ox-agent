package com.personalagent.platform.genai

import com.personalagent.domain.privacy.DeterministicPrivacyGate
import com.personalagent.domain.privacy.EgressProtocol
import com.personalagent.domain.privacy.PrivacyGate
import java.time.Clock

/**
 * Debug builds reach Apple Foundation Models (`fm serve`) on the developer's Mac through `adb
 * reverse tcp:1976 tcp:1976`. Only the explanation protocol is enabled.
 */
object ModelBackends {
    val model: TextModel? = LoopbackFoundationModel()

    fun gate(clock: Clock): PrivacyGate =
        DeterministicPrivacyGate(clock, setOf(EgressProtocol.LOCAL_MODEL_EXPLANATION_V1))
}
