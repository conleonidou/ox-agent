package com.personalagent.domain.merchantresolver

import com.personalagent.benchmark.SyntheticFixtures
import com.personalagent.core.model.*
import com.personalagent.core.testing.InMemoryLifeGraph
import com.personalagent.domain.transactions.*
import java.time.Clock
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class MerchantResolverTest {
    private suspend fun graph(): InMemoryLifeGraph {
        val graph = InMemoryLifeGraph(Clock.systemUTC())
        val catalog = FictionalMerchantCatalog.load()
        catalog.merchants.forEach { graph.merchants.save(it) }
        catalog.aliases.forEach { graph.merchants.addAlias(it) }
        return graph
    }

    @Test
    fun catalogOrderDoesNotAffectScoresAndResolutionDoesNotWrite() = runTest {
        val graph = graph()
        val before = graph.merchants.snapshot()
        val reversed =
            object : com.personalagent.domain.lifegraph.MerchantRepository by graph.merchants {
                override suspend fun snapshot(): MerchantCatalog =
                    MerchantCatalog(before.merchants.reversed(), before.aliases.reversed())
            }
        val context = ResolutionContext(category = "CAFE")
        assertEquals(
            DeterministicMerchantResolver(graph.merchants).resolve("Coffee Lab", context),
            DeterministicMerchantResolver(reversed).resolve("Coffee Lab", context),
        )
        assertEquals(before, graph.merchants.snapshot())
    }

    @Test
    fun allExplicitCorrectionsInfluenceLaterIdenticalDescriptors() = runTest {
        val graph = graph()
        val resolver = DeterministicMerchantResolver(graph.merchants)
        for (merchant in FictionalMerchantCatalog.load().merchants) {
            val descriptor = "recurring obscure ${merchant.id}"
            resolver.confirm(descriptor, merchant.id)
            assertEquals(
                merchant.id,
                resolver.resolve(descriptor, ResolutionContext()).merchant?.id,
            )
        }
    }

    @Test
    fun goldenMetrics() = runTest {
        val resolver = DeterministicMerchantResolver(graph().merchants)
        val rows =
            Json.parseToJsonElement(
                    checkNotNull(javaClass.getResourceAsStream("/merchant-resolution-golden.json"))
                        .bufferedReader()
                        .use { it.readText() }
                )
                .jsonArray
        assertEquals(100, rows.size)
        var labeled = 0
        var topCorrect = 0
        var auto = 0
        var autoCorrect = 0
        var unresolved = 0
        for (item in rows) {
            val row = item.jsonObject
            val expected = row.getValue("expected_merchant_id").jsonPrimitive.contentOrNull
            val result =
                resolver.resolve(
                    row.getValue("descriptor").jsonPrimitive.content,
                    ResolutionContext(category = row.getValue("category").jsonPrimitive.content),
                )
            assertEquals(
                row.getValue("id").jsonPrimitive.content,
                row.getValue("expected_status").jsonPrimitive.content,
                result.status.name,
            )
            if (expected != null) {
                labeled++
                if (result.candidates.first().merchantId == expected) topCorrect++
            }
            if (result.status == ResolutionStatus.RESOLVED) {
                auto++
                if (result.merchant?.id == expected) autoCorrect++
            }
            if (result.status == ResolutionStatus.UNRESOLVED) unresolved++
        }
        assertTrue(topCorrect.toDouble() / labeled >= .9)
        assertTrue(auto > 0 && autoCorrect.toDouble() / auto >= .95)
        assertTrue(unresolved.toDouble() / rows.size <= .2)
        println(
            "Fixture metrics: top-1 $topCorrect/$labeled; automatic $autoCorrect/$auto; unresolved $unresolved/${rows.size}"
        )
    }

    @Test
    fun normalizationIsIdempotentAndPreservesBranchesAndNumbers() {
        val cases =
            mapOf(
                " ＳＱ *Ｃｏｆｆｅｅ　Ｌａｂ TERM#A12 " to "COFFEE LAB",
                "CoffeeLab*Ledra" to "COFFEELAB LEDRA",
                "Studio 54 STORE#42" to "STUDIO 54",
                "Café Δέντρο" to "CAFÉ ΔΈΝΤΡΟ",
            )
        cases.forEach { (input, expected) ->
            assertEquals(expected, MerchantNormalizer.normalize(input))
            assertEquals(expected, MerchantNormalizer.normalize(expected))
        }
        assertNotEquals(
            MerchantNormalizer.normalize("Coffee Lab NIC"),
            MerchantNormalizer.normalize("Coffee Lab LIM"),
        )
    }

    @Test
    fun weightsAndThresholdsAreExact() = runTest {
        assertEquals(1.0, MerchantScoring.score(1.0, 1.0, 1.0, 1.0, 1.0), 0.0)
        assertEquals(.7, MerchantScoring.score(1.0, 1.0, 0.0, null, 0.0), 0.0)
        val graph = graph()
        val resolver = DeterministicMerchantResolver(graph.merchants)
        assertEquals(
            ResolutionStatus.TENTATIVE,
            resolver.resolve("Coffee Lab", ResolutionContext()).status,
        )
        assertEquals(
            ResolutionStatus.RESOLVED,
            resolver.resolve("Coffee Lab", ResolutionContext(category = "CAFE")).status,
        )
        assertEquals(
            ResolutionStatus.TENTATIVE,
            resolver
                .resolve("Coffee Lab", ResolutionContext(location = mapOf("merchant-01" to .66)))
                .status,
        )
        val bare = InMemoryLifeGraph(Clock.systemUTC())
        bare.merchants.save(
            Merchant("one", "Example", "EXAMPLE", "CAFE", resolutionConfidence = 1.0)
        )
        val simple = DeterministicMerchantResolver(bare.merchants)
        assertEquals(
            ResolutionStatus.TENTATIVE,
            simple
                .resolve(
                    "Example",
                    ResolutionContext(category = "CAFE", history = mapOf("one" to 1.0)),
                )
                .status,
        )
        assertEquals(
            ResolutionStatus.UNRESOLVED,
            simple
                .resolve(
                    "Example",
                    ResolutionContext(category = "CAFE", history = mapOf("one" to .99)),
                )
                .status,
        )
    }

    @Test
    fun tiesAndNearTiesNeverChooseAnIdArbitrarily() = runTest {
        val graph = InMemoryLifeGraph(Clock.systemUTC())
        for (id in listOf("b", "a")) graph.merchants.save(
            Merchant(id, "Twin Cafe", "TWIN CAFE", "CAFE", resolutionConfidence = 1.0)
        )
        val resolver = DeterministicMerchantResolver(graph.merchants)
        val tied =
            resolver.resolve(
                "Twin Cafe",
                ResolutionContext(
                    "CAFE",
                    mapOf("a" to 1.0, "b" to 1.0),
                    mapOf("a" to 1.0, "b" to 1.0),
                ),
            )
        assertEquals(ResolutionStatus.AMBIGUOUS, tied.status)
        assertNull(tied.merchant)
        assertEquals(listOf("a", "b"), tied.candidates.map { it.merchantId })
        val close =
            resolver.resolve(
                "Twin Cafe",
                ResolutionContext(
                    "CAFE",
                    mapOf("a" to 1.0, "b" to .9),
                    mapOf("a" to 1.0, "b" to 1.0),
                ),
            )
        assertEquals(ResolutionStatus.AMBIGUOUS, close.status)
    }

    @Test
    fun explicitCorrectionsOverrideScoresAndCanBeReassigned() = runTest {
        val graph = graph()
        val resolver = DeterministicMerchantResolver(graph.merchants)
        resolver.confirm("odd recurring descriptor", "merchant-01")
        val first = resolver.resolve("ODD RECURRING DESCRIPTOR", ResolutionContext())
        assertEquals("merchant-01", first.merchant?.id)
        assertEquals("USER_CONFIRMED_ALIAS", first.reason)
        resolver.confirm("odd recurring descriptor", "merchant-01")
        assertEquals(
            1,
            graph.merchants
                .snapshot()
                .aliases
                .single { it.normalizedAlias == "ODD RECURRING DESCRIPTOR" }
                .version,
        )
        resolver.confirm("odd recurring descriptor", "merchant-02")
        assertEquals(
            "merchant-02",
            resolver.resolve("odd recurring descriptor", ResolutionContext()).merchant?.id,
        )
        assertTrue(graph.merchants.find("merchant-02")!!.userConfirmed)
        assertEquals(
            2,
            graph.merchants
                .snapshot()
                .aliases
                .single { it.normalizedAlias == "ODD RECURRING DESCRIPTOR" }
                .version,
        )
    }

    @Test
    fun invalidAndEmptyInputsDoNotProduceMerchants() = runTest {
        val resolver = DeterministicMerchantResolver(graph().merchants)
        assertEquals(
            ResolutionStatus.UNRESOLVED,
            resolver.resolve("***", ResolutionContext()).status,
        )
        assertEquals(
            ResolutionStatus.UNRESOLVED,
            resolver.resolve("No such merchant anywhere", ResolutionContext()).status,
        )
        for (value in listOf(Double.NaN, Double.POSITIVE_INFINITY, -.1, 1.1)) {
            try {
                ResolutionContext(history = mapOf("a" to value))
                fail()
            } catch (_: IllegalArgumentException) {}
        }
        try {
            resolver.confirm("***", "merchant-01")
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            resolver.confirm("valid descriptor", "missing")
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            MerchantNormalizer.normalize("A".repeat(513))
            fail()
        } catch (_: IllegalArgumentException) {}
    }

    @Test
    fun parserOutputResolvesThroughCatalogWithEvidence() = runTest {
        val resolver = DeterministicMerchantResolver(graph().merchants)
        val parser = DeterministicTransactionParser()
        for (row in SyntheticFixtures.bundled("coffee-lab-weekly").transactions) {
            val parsed =
                parser.parse(
                    NotificationEnvelope(
                        row.sourcePackage,
                        row.occurredAt,
                        row.title,
                        row.text,
                        null,
                        null,
                    )
                ) as ParseResult.Success
            val result =
                resolver.resolve(
                    parsed.value.merchantDescriptor!!,
                    ResolutionContext(category = "CAFE"),
                )
            assertEquals("merchant-01", result.merchant?.id)
            assertEquals(1.0, result.candidates.first().alias, 0.0)
            assertEquals(.8, result.confidence, 0.0)
        }
    }
}
