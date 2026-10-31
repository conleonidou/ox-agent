package com.personalagent.domain.merchantresolver

import com.personalagent.core.model.Merchant
import com.personalagent.core.model.MerchantAlias
import com.personalagent.core.model.MerchantCatalog
import com.personalagent.core.testing.GoldenFixtures
import com.personalagent.domain.lifegraph.MerchantRepository
import java.util.Random
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/**
 * Golden fixtures for the TypeScript merchant normalizer and resolver (mobile/src/core/merchants).
 */
class ResolverGoldenExport {
    private val catalog = FictionalMerchantCatalog.load()

    private class Snapshot(private val catalog: MerchantCatalog) : MerchantRepository {
        override suspend fun snapshot() = catalog

        override suspend fun confirmAlias(normalizedAlias: String, merchantId: String) =
            error("read-only")

        override suspend fun save(merchant: Merchant) = error("read-only")

        override suspend fun find(id: String) = catalog.merchants.find { it.id == id }

        override suspend fun addAlias(alias: MerchantAlias) = error("read-only")

        override suspend fun findByAlias(normalizedAlias: String) = error("unused")
    }

    private val handcrafted =
        listOf(
            "",
            "   ",
            "Coffee Lab",
            "  coffee   lab  ",
            "COFFEE LAB NIC",
            "CoffeeLab*LEDRA",
            "PAYPAL *Coffee Lab",
            "PAYPAL*COFFEE LAB",
            "SQ *Blue Kite Bakery",
            "SQ*BLUE KITE",
            "Coffee Lab TERM #12",
            "Coffee Lab TERMINAL # A-9",
            "Coffee Lab STORE#0042",
            "Coffee Lab STORE # x",
            "Ｃｏｆｆｅｅ　Ｌａｂ",
            "Café Lab",
            "Café Lab",
            "ﬁne foods",
            "straße",
            "İstanbul ı",
            "σοφίας",
            "Coffee Lab",
            "Coffee Lab 1",
            "Coffee​Lab",
            "﻿Coffee Lab﻿",
            "Coffee\tLab\n",
            "Coffee\u000bLab\u001c",
            "\u001fCoffee Lab\u001c",
            "Coffee　Lab",
            "Coffee 😀 Lab",
            "٣² Ⅻ",
            "--Coffee--Lab--",
            "123 456",
            "A".repeat(512),
            // Java's `$` also matches before a final line terminator; the TypeScript port must too.
            "Coffee Lab TERM #12\u0085",
            "Coffee Lab STORE #7\u2028",
            "Coffee Lab TERM #12\r\n",
            "Coffee Lab TERM #12 \u0085x",
            // Java's regex `\s` is ASCII-only; JavaScript's also matches U+FEFF and U+00A0.
            "PAYPAL﻿*Coffee Lab",
            "SQ * Blue Kite",
            "Coffee Lab﻿TERM #1",
            "Coffee Lab TERM #1",
        )

    private val alphabet: List<String> =
        (('a'..'z') + ('A'..'Z') + ('0'..'9')).map { it.toString() } +
            listOf(
                " ",
                "  ",
                "*",
                "#",
                "-",
                ".",
                "/",
                "&",
                "'",
                " ",
                " ",
                " ",
                "　",
                "\t",
                "\n",
                "\u000b",
                "\u001c",
                "\u001f",
                "﻿",
                "​",
                "é",
                "é",
                "ﬁ",
                "Ａ",
                "１",
                "İ",
                "ı",
                "ß",
                "ς",
                "😀",
                "٣",
                "²",
                "Ⅻ",
                "PAYPAL *",
                "SQ *",
                " TERM #12",
                " STORE # A-1",
                " TERMINAL #9",
            )

    private fun fuzz(random: Random): String = buildString {
        repeat(random.nextInt(24)) { append(alphabet[random.nextInt(alphabet.size)]) }
    }

    private fun candidate(c: MerchantCandidateScore) =
        listOf(c.merchantId, c.lexical, c.alias, c.category, c.location, c.history, c.finalScore)

    @Test
    fun goldenFixtureMatchesTheKotlinResolver() = runBlocking {
        val random = Random(20261031)
        val normalizeInputs = handcrafted + List(400) { fuzz(random) }
        val normalizeCases = normalizeInputs.map { listOf(it, MerchantNormalizer.normalize(it)) }
        val lexicalCases =
            List(200) {
                    val a = MerchantNormalizer.normalize(fuzz(random))
                    val b =
                        if (it % 3 == 0) a.dropLast(1) + "X"
                        else MerchantNormalizer.normalize(fuzz(random))
                    a to b
                }
                .plus(
                    listOf(
                        "" to "",
                        "COFFEE LAB" to "COFFEE LAB",
                        "COFFEE LAB" to "COFEE LAB",
                        "" to "X",
                    )
                )
                .map { (a, b) -> listOf(a, b, MerchantScoring.lexical(a, b)) }
        val scoreCases =
            List(100) {
                    listOf(
                        random.nextDouble(),
                        if (random.nextBoolean()) 1.0 else 0.0,
                        if (random.nextBoolean()) 1.0 else 0.0,
                        if (random.nextInt(3) == 0) null else random.nextDouble(),
                        random.nextDouble(),
                    )
                }
                .map {
                    it +
                        MerchantScoring.score(
                            it[0] as Double,
                            it[1] as Double,
                            it[2] as Double,
                            it[3] as Double?,
                            it[4] as Double,
                        )
                }
        val rawRows =
            Json.parseToJsonElement(
                    checkNotNull(javaClass.getResourceAsStream("/merchant-catalog.json"))
                        .bufferedReader()
                        .use { it.readText() }
                )
                .jsonArray
                .map { it.jsonObject }
        val descriptors =
            rawRows.flatMap { row ->
                val name = row.getValue("name").jsonPrimitive.content
                row.getValue("aliases").jsonArray.map { it.jsonPrimitive.content } +
                    listOf(
                        name,
                        name.drop(1),
                        name.lowercase() + " TERM #7",
                        "PAYPAL *" + name.take(6),
                    )
            } +
                listOf(
                    "",
                    "   ",
                    "Unknown Shop",
                    "Coffee Labb",
                    "Cofee Lab",
                    "Blue Kite",
                    "CL NICOSIA",
                    "Coffee Lab X",
                    "COFFEE LAB ANNEX",
                ) +
                List(40) { fuzz(random) }
        val contexts =
            listOf(
                ResolutionContext(),
                ResolutionContext(category = "CAFE"),
                ResolutionContext(category = " cafe "),
                ResolutionContext(location = mapOf("merchant-01" to 0.9, "merchant-02" to 0.4)),
                ResolutionContext(history = mapOf("merchant-02" to 1.0, "merchant-03" to 0.5)),
                ResolutionContext(
                    category = "BOOKS",
                    location = mapOf("merchant-02" to 1.0),
                    history = mapOf("merchant-02" to 0.7),
                ),
                // Two equally scored cafes: the resolver must stay AMBIGUOUS, never pick one.
                ResolutionContext(
                    category = "CAFE",
                    location = mapOf("merchant-01" to 1.0, "merchant-98" to 1.0),
                    history = mapOf("merchant-01" to 1.0, "merchant-98" to 1.0),
                ),
            )
        val confirmed =
            MerchantCatalog(
                catalog.merchants,
                catalog.aliases +
                    MerchantAlias("CL NICOSIA", "merchant-03", 2, userConfirmed = true),
            )
        // A second cafe with the same name and no aliases, to exercise the ambiguity margin.
        val duplicate =
            MerchantCatalog(
                catalog.merchants +
                    Merchant(
                        "merchant-98",
                        "Coffee Lab",
                        "COFFEE LAB",
                        "CAFE",
                        resolutionConfidence = 1.0,
                    ),
                catalog.aliases,
            )
        val repositories = listOf(catalog, confirmed, duplicate)
        val resolveCases =
            repositories.indices.flatMap { r ->
                val resolver = DeterministicMerchantResolver(Snapshot(repositories[r]))
                descriptors.flatMap { d ->
                    contexts.indices.map { c ->
                        val res = resolver.resolve(d, contexts[c])
                        listOf(
                            r,
                            d,
                            c,
                            res.normalizedDescriptor,
                            res.status.name,
                            res.merchant?.id,
                            res.confidence,
                            res.reason,
                            res.candidates.size,
                            res.candidates.take(3).map(::candidate),
                        )
                    }
                }
            }
        GoldenFixtures.check(
            "merchant-resolver.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by ResolverGoldenExport (domain:merchantresolver). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "catalogRows" to
                    rawRows.map { row ->
                        linkedMapOf(
                            "id" to row.getValue("id").jsonPrimitive.content,
                            "name" to row.getValue("name").jsonPrimitive.content,
                            "category" to row.getValue("category").jsonPrimitive.content,
                            "aliases" to
                                row.getValue("aliases").jsonArray.map { it.jsonPrimitive.content },
                        )
                    },
                "catalog" to
                    linkedMapOf(
                        "merchants" to
                            catalog.merchants.map {
                                listOf(it.id, it.displayName, it.normalizedName, it.category)
                            },
                        "aliases" to
                            catalog.aliases.map { listOf(it.normalizedAlias, it.merchantId) },
                    ),
                "confirmedAlias" to listOf("CL NICOSIA", "merchant-03", 2),
                "duplicateMerchant" to listOf("merchant-98", "Coffee Lab", "COFFEE LAB", "CAFE"),
                "contexts" to
                    contexts.map {
                        linkedMapOf(
                            "category" to it.category,
                            "location" to LinkedHashMap(it.location),
                            "history" to LinkedHashMap(it.history),
                        )
                    },
                "normalize" to normalizeCases,
                "lexical" to lexicalCases,
                "score" to scoreCases,
                "resolveFields" to
                    listOf(
                        "repository",
                        "descriptor",
                        "context",
                        "normalized",
                        "status",
                        "merchantId",
                        "confidence",
                        "reason",
                        "candidateCount",
                        "top3[id, lexical, alias, category, location, history, final]",
                    ),
                "resolve" to resolveCases,
            ),
        )
    }
}
