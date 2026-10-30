package com.personalagent.platform.genai

import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class LoopbackFoundationModelTest {
    @Test
    fun endpointIsLoopbackAndModelIsPinnedToOnDevice() {
        assertEquals("http://127.0.0.1:1976/v1/chat/completions", LoopbackFoundationModel.ENDPOINT)
        val body = Json.parseToJsonElement(LoopbackFoundationModel.requestBody("sys", "facts"))
        assertEquals("system", body.jsonObject.getValue("model").jsonPrimitive.content)
        assertEquals(
            listOf("system" to "sys", "user" to "facts"),
            body.jsonObject.getValue("messages").jsonArray.map {
                it.jsonObject.getValue("role").jsonPrimitive.content to
                    it.jsonObject.getValue("content").jsonPrimitive.content
            },
        )
    }

    @Test
    fun responseFromAnyOtherModelIsRejected() {
        fun reply(model: String?) =
            """{${model?.let { "\"model\":\"$it\"," } ?: ""}"choices":[{"message":{"role":"assistant","content":"Hi"}}]}"""
        assertEquals("Hi", LoopbackFoundationModel.parseResponse(reply("system")))
        assertEquals("Hi", LoopbackFoundationModel.parseResponse(reply(null)))
        assertThrows(IllegalStateException::class.java) {
            LoopbackFoundationModel.parseResponse(reply("pcc"))
        }
        assertThrows(Exception::class.java) { LoopbackFoundationModel.parseResponse("{}") }
    }

    @Test
    fun debugBackendEnablesOnlyTheExplanationProtocol() {
        assertNotNull(ModelBackends.model)
        val gate = ModelBackends.gate(java.time.Clock.systemUTC())
        val explain =
            com.personalagent.domain.privacy.EgressRequest(
                com.personalagent.domain.privacy.EgressPurpose.RELATIONSHIP_EXPLANATION,
                com.personalagent.domain.privacy.DestinationClass.MODEL_PROVIDER,
                com.personalagent.domain.privacy.PayloadClass.EXPLANATION_FACTS,
                userInitiated = true,
            )
        assertTrue(gate.evaluate(explain) is com.personalagent.domain.privacy.EgressDecision.Allow)
        val metric =
            com.personalagent.domain.privacy.EgressRequest(
                com.personalagent.domain.privacy.EgressPurpose.ANALYTICS,
                com.personalagent.domain.privacy.DestinationClass.ANALYTICS,
                com.personalagent.domain.privacy.PayloadClass.PRIVACY_SAFE_METRIC,
            )
        assertTrue(gate.evaluate(metric) is com.personalagent.domain.privacy.EgressDecision.Deny)
    }
}
