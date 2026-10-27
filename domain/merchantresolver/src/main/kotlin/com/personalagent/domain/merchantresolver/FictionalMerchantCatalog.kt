package com.personalagent.domain.merchantresolver

import com.personalagent.core.model.*
import kotlinx.serialization.json.*

/** Fixture catalog only; loading does not modify or overwrite a user's stored catalog. */
public object FictionalMerchantCatalog {
    public fun load(): MerchantCatalog {
        val json =
            checkNotNull(javaClass.getResourceAsStream("/merchant-catalog.json"))
                .bufferedReader()
                .use { it.readText() }
        val rows = Json.parseToJsonElement(json).jsonArray.map { it.jsonObject }
        val merchants =
            rows.map { row ->
                Merchant(
                    row.getValue("id").jsonPrimitive.content,
                    row.getValue("name").jsonPrimitive.content,
                    MerchantNormalizer.normalize(row.getValue("name").jsonPrimitive.content),
                    row.getValue("category").jsonPrimitive.content,
                    resolutionConfidence = 1.0,
                )
            }
        val aliases =
            rows.flatMap { row ->
                row.getValue("aliases").jsonArray.map {
                    MerchantAlias(
                        MerchantNormalizer.normalize(it.jsonPrimitive.content),
                        row.getValue("id").jsonPrimitive.content,
                    )
                }
            }
        require(merchants.map { it.id }.toSet().size == merchants.size)
        require(aliases.map { it.normalizedAlias }.toSet().size == aliases.size)
        return MerchantCatalog(merchants, aliases)
    }
}
