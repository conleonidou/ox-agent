package com.personalagent.domain.offers

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import java.time.Instant
import java.time.format.DateTimeParseException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.*

public enum class CampaignRejection {
    TOO_LARGE,
    TOO_DEEP,
    DUPLICATE_FIELD,
    MALFORMED_JSON,
    UNSUPPORTED_VERSION,
    UNKNOWN_FIELD,
    MISSING_FIELD,
    UNKNOWN_OPERATOR,
    INVALID_VALUE,
    CONSTRAINT_VIOLATION,
}

public sealed interface CampaignDecodeResult {
    public data class Accepted(val campaign: Campaign) : CampaignDecodeResult

    public data class Rejected(val reason: CampaignRejection) : CampaignDecodeResult
}

/**
 * Strict decoder for untrusted campaign definitions (version 1). Rules are data, never code: only
 * the operators in [CampaignCondition] exist, every field is typed, and anything unknown is
 * rejected. Size, nesting and duplicate keys are checked before parsing so hostile input cannot
 * exhaust the stack or rely on parser-specific duplicate handling. Decoding never throws.
 *
 * ```json
 * {"version": 1, "id": "c-1", "merchantId": "merchant-01", "synthetic": true,
 *  "validFrom": "2026-01-01T00:00:00Z", "validUntil": "2026-12-31T00:00:00Z",
 *  "rule": {"all": [{"stateIn": ["AT_RISK", "LAPSED"]},
 *                   {"eventCount": {"window": "D365", "min": 4}}]}}
 * ```
 */
public object CampaignRuleDecoder {
    public const val MAX_INPUT_CHARS: Int = 8192
    public const val MAX_JSON_NESTING: Int = 16

    private val ROOT_FIELDS =
        setOf("version", "id", "merchantId", "synthetic", "validFrom", "validUntil", "rule")
    private val INTEGER = Regex("-?[0-9]{1,9}")

    private class Reject(val reason: CampaignRejection) : Exception() {
        override fun fillInStackTrace(): Throwable = this
    }

    public fun decode(json: String): CampaignDecodeResult =
        try {
            if (json.length > MAX_INPUT_CHARS) reject(CampaignRejection.TOO_LARGE)
            prescan(json)
            val root =
                try {
                    Json.parseToJsonElement(json)
                } catch (_: SerializationException) {
                    reject(CampaignRejection.MALFORMED_JSON)
                }
            CampaignDecodeResult.Accepted(campaign(root))
        } catch (e: Reject) {
            CampaignDecodeResult.Rejected(e.reason)
        }

    private fun reject(reason: CampaignRejection): Nothing = throw Reject(reason)

    private fun campaign(element: JsonElement): Campaign {
        val root = fields(element, ROOT_FIELDS, required = ROOT_FIELDS)
        if (int(root.getValue("version")) != 1) reject(CampaignRejection.UNSUPPORTED_VERSION)
        val rule = condition(root.getValue("rule"))
        return constrained {
            Campaign(
                string(root.getValue("id")),
                string(root.getValue("merchantId")),
                rule,
                instant(root.getValue("validFrom")),
                instant(root.getValue("validUntil")),
                boolean(root.getValue("synthetic")),
            )
        }
    }

    private fun condition(element: JsonElement): CampaignCondition {
        val node = element as? JsonObject ?: reject(CampaignRejection.INVALID_VALUE)
        if (node.size != 1) reject(CampaignRejection.INVALID_VALUE)
        val (operator, value) = node.entries.single()
        return when (operator) {
            "all" -> constrained { CampaignCondition.All(children(value)) }
            "anyOf" -> constrained { CampaignCondition.AnyOf(children(value)) }
            "stateIn" -> {
                val names = array(value, CampaignLimits.MAX_CHILDREN).map(::string)
                if (names.toSet().size != names.size) reject(CampaignRejection.INVALID_VALUE)
                constrained {
                    CampaignCondition.StateIn(names.map { enum<RelationshipState>(it) }.toSet())
                }
            }
            "eventCount" -> {
                val fields = fields(value, setOf("window", "min", "max"), setOf("window"))
                val window = enum<EventWindow>(string(fields.getValue("window")))
                constrained {
                    CampaignCondition.EventCount(
                        window,
                        fields["min"]?.let(::int),
                        fields["max"]?.let(::int),
                    )
                }
            }
            "daysSinceLastPurchase" -> {
                val fields = fields(value, setOf("min", "max"), emptySet())
                constrained {
                    CampaignCondition.DaysSinceLastPurchase(
                        fields["min"]?.let(::int),
                        fields["max"]?.let(::int),
                    )
                }
            }
            "negativeEventAtLeast" ->
                CampaignCondition.NegativeEventAtLeast(enum<NegativeEventSeverity>(string(value)))
            else -> reject(CampaignRejection.UNKNOWN_OPERATOR)
        }
    }

    private fun children(value: JsonElement) =
        array(value, CampaignLimits.MAX_CHILDREN).map(::condition)

    private fun fields(
        element: JsonElement,
        allowed: Set<String>,
        required: Set<String>,
    ): JsonObject {
        val node = element as? JsonObject ?: reject(CampaignRejection.INVALID_VALUE)
        if (!allowed.containsAll(node.keys)) reject(CampaignRejection.UNKNOWN_FIELD)
        if (!node.keys.containsAll(required)) reject(CampaignRejection.MISSING_FIELD)
        return node
    }

    private fun array(element: JsonElement, max: Int): JsonArray {
        val array = element as? JsonArray ?: reject(CampaignRejection.INVALID_VALUE)
        if (array.size > max) reject(CampaignRejection.CONSTRAINT_VIOLATION)
        return array
    }

    private fun primitive(element: JsonElement, string: Boolean): String {
        val p = element as? JsonPrimitive ?: reject(CampaignRejection.INVALID_VALUE)
        if (p is JsonNull || p.isString != string) reject(CampaignRejection.INVALID_VALUE)
        return p.content
    }

    private fun string(element: JsonElement) = primitive(element, string = true)

    private fun int(element: JsonElement): Int {
        val text = primitive(element, string = false)
        if (!INTEGER.matches(text)) reject(CampaignRejection.INVALID_VALUE)
        return text.toInt()
    }

    private fun boolean(element: JsonElement): Boolean =
        when (primitive(element, string = false)) {
            "true" -> true
            "false" -> false
            else -> reject(CampaignRejection.INVALID_VALUE)
        }

    private fun instant(element: JsonElement): Instant =
        try {
            Instant.parse(string(element))
        } catch (_: DateTimeParseException) {
            reject(CampaignRejection.INVALID_VALUE)
        }

    private inline fun <reified E : Enum<E>> enum(name: String): E =
        enumValues<E>().firstOrNull { it.name == name } ?: reject(CampaignRejection.INVALID_VALUE)

    private inline fun <T> constrained(block: () -> T): T =
        try {
            block()
        } catch (_: IllegalArgumentException) {
            reject(CampaignRejection.CONSTRAINT_VIOLATION)
        }

    /**
     * Bounds nesting and rejects duplicate object keys (compared after unescaping) without
     * recursion. Syntax errors are left to the parser.
     */
    private fun prescan(json: String) {
        class Frame(val obj: Boolean) {
            val keys = HashSet<String>()
            var expectKey = obj
        }
        val stack = ArrayDeque<Frame>()
        var i = 0
        while (i < json.length) {
            when (json[i]) {
                '{',
                '[' -> {
                    stack.addLast(Frame(json[i] == '{'))
                    if (stack.size > MAX_JSON_NESTING) reject(CampaignRejection.TOO_DEEP)
                }
                '}',
                ']' -> stack.removeLastOrNull()
                ',' -> stack.lastOrNull()?.let { if (it.obj) it.expectKey = true }
                '"' -> {
                    val key = StringBuilder()
                    i++
                    while (i < json.length && json[i] != '"') {
                        if (json[i] == '\\' && i + 1 < json.length) {
                            i++
                            when (val c = json[i]) {
                                'u' -> {
                                    val hex = json.substring(i + 1, minOf(i + 5, json.length))
                                    key.append(hex.toIntOrNull(16)?.toChar() ?: '?')
                                    i += 4
                                }
                                'b' -> key.append('\b')
                                'f' -> key.append('\u000c')
                                'n' -> key.append('\n')
                                'r' -> key.append('\r')
                                't' -> key.append('\t')
                                else -> key.append(c) // \" \\ \/ decode to themselves
                            }
                        } else {
                            key.append(json[i])
                        }
                        i++
                    }
                    val frame = stack.lastOrNull()
                    if (frame != null && frame.expectKey) {
                        if (!frame.keys.add(key.toString())) {
                            reject(CampaignRejection.DUPLICATE_FIELD)
                        }
                        frame.expectKey = false
                    }
                }
            }
            i++
        }
    }
}
