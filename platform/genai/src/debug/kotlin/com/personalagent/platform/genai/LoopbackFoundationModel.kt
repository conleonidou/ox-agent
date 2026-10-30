package com.personalagent.platform.genai

import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

/**
 * OpenAI-compatible client for `fm serve` on loopback only. The endpoint is a constant and the
 * model is pinned to Apple's on-device `system` model; a response naming any other model (for
 * example `pcc`, Private Cloud Compute) is rejected. Nothing is logged or stored.
 */
internal class LoopbackFoundationModel : TextModel {
    override suspend fun complete(system: String, user: String): String =
        withContext(Dispatchers.IO) {
            val connection = URL(ENDPOINT).openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.connectTimeout = 2_000
                connection.readTimeout = 15_000
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(requestBody(system, user).toByteArray()) }
                check(connection.responseCode == HttpURLConnection.HTTP_OK)
                parseResponse(connection.inputStream.bufferedReader().use { readBounded(it) })
            } finally {
                connection.disconnect()
            }
        }

    internal companion object {
        const val ENDPOINT = "http://127.0.0.1:1976/v1/chat/completions"
        const val MODEL = "system"
        private const val MAX_RESPONSE_CHARS = 64 * 1024

        fun requestBody(system: String, user: String): String =
            buildJsonObject {
                    put("model", MODEL)
                    put("stream", false)
                    put("temperature", 0.2)
                    putJsonArray("messages") {
                        addJsonObject {
                            put("role", "system")
                            put("content", system)
                        }
                        addJsonObject {
                            put("role", "user")
                            put("content", user)
                        }
                    }
                }
                .toString()

        fun parseResponse(body: String): String {
            val root = Json.parseToJsonElement(body).jsonObject
            root["model"]?.jsonPrimitive?.content?.let { check(it == MODEL) { "Unexpected model" } }
            return root
                .getValue("choices")
                .jsonArray
                .first()
                .jsonObject
                .getValue("message")
                .jsonObject
                .getValue("content")
                .jsonPrimitive
                .content
        }

        private fun readBounded(reader: java.io.Reader): String {
            val out = StringBuilder()
            val buffer = CharArray(4096)
            while (true) {
                val n = reader.read(buffer)
                if (n < 0) break
                out.append(buffer, 0, n)
                check(out.length <= MAX_RESPONSE_CHARS) { "Response too large" }
            }
            return out.toString()
        }
    }
}
