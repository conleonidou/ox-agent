package com.personalagent.core.testing

import java.io.File
import org.junit.Assert.assertEquals

/**
 * Golden fixtures for the React Native port (docs/ios-architecture-plan.md, section 5). The frozen
 * Kotlin code is the reference; fixtures live in mobile/test/golden and the TypeScript core must
 * reproduce them. Run tests with `OX_EXPORT_GOLDEN=1` to regenerate; otherwise a fixture that no
 * longer matches the Kotlin output fails the test.
 */
public object GoldenFixtures {
    /**
     * Writes (when exporting) and verifies [name] in mobile/test/golden from a module directory.
     */
    public fun check(name: String, document: Any?) {
        val file = File("../../mobile/test/golden/$name")
        val generated = json(document, 0) + "\n"
        if (System.getenv("OX_EXPORT_GOLDEN") == "1") {
            file.parentFile.mkdirs()
            file.writeText(generated)
        }
        assertEquals(
            "mobile/test/golden/$name is stale; regenerate with OX_EXPORT_GOLDEN=1",
            generated,
            file.readText(),
        )
    }

    /**
     * Minimal deterministic JSON: maps keep insertion order, lists of lists are one row per line
     * (reviewable diffs), and doubles use Kotlin's round-trip representation so the TypeScript side
     * parses the identical IEEE value.
     */
    public fun json(v: Any?, depth: Int = 0): String =
        when (v) {
            null -> "null"
            is String -> quote(v)
            is Boolean,
            is Int,
            is Long -> v.toString()
            is Double -> {
                require(v.isFinite()) { "Non-finite double in golden fixture" }
                v.toString()
            }
            is Map<*, *> -> {
                val pad = "  ".repeat(depth + 1)
                v.entries.joinToString(",\n", "{\n", "\n" + "  ".repeat(depth) + "}") {
                    pad + quote(it.key as String) + ": " + json(it.value, depth + 1)
                }
            }
            is List<*> ->
                if (v.isNotEmpty() && v.all { it is List<*> || it is Map<*, *> }) {
                    val pad = "  ".repeat(depth + 1)
                    v.joinToString(",\n", "[\n", "\n" + "  ".repeat(depth) + "]") {
                        pad + json(it, depth + 1)
                    }
                } else v.joinToString(", ", "[", "]") { json(it, depth + 1) }
            else -> error("Unsupported ${v::class}")
        }

    private fun quote(s: String): String = buildString {
        append('"')
        for (c in s) {
            when {
                c == '"' -> append("\\\"")
                c == '\\' -> append("\\\\")
                c == '\n' -> append("\\n")
                c.code < 0x20 || c.code in 0x7F..0x9F || c.isSurrogate() || !c.isDefined() ->
                    append("\\u%04x".format(c.code))
                else -> append(c)
            }
        }
        append('"')
    }
}
