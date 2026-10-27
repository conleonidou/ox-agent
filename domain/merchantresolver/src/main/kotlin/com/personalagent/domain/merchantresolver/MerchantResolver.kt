package com.personalagent.domain.merchantresolver

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.MerchantRepository
import java.text.Normalizer
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

public object MerchantNormalizer {
    public fun normalize(raw: String): String {
        require(raw.length <= 512)
        return Normalizer.normalize(raw, Normalizer.Form.NFKC)
            .uppercase(Locale.ROOT)
            .replace(Regex("[\\p{Z}\\s]+"), " ")
            .trim()
            .replace(Regex("^(?:PAYPAL|SQ)\\s*\\*\\s*"), "")
            .replace(Regex("\\s+(?:TERM(?:INAL)?|STORE)\\s*#\\s*[A-Z0-9-]+$"), "")
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()
    }
}

public data class ResolutionContext(
    val category: String? = null,
    val location: Map<String, Double> = emptyMap(),
    val history: Map<String, Double> = emptyMap(),
) {
    init {
        require((location.values + history.values).all { it.isFinite() && it in 0.0..1.0 })
    }
}

public data class MerchantCandidateScore(
    val merchantId: String,
    val lexical: Double,
    val alias: Double,
    val category: Double,
    val location: Double?,
    val history: Double,
    val finalScore: Double,
)

public enum class ResolutionStatus {
    RESOLVED,
    TENTATIVE,
    AMBIGUOUS,
    UNRESOLVED,
}

public data class MerchantResolution(
    val normalizedDescriptor: String,
    val status: ResolutionStatus,
    val merchant: Merchant?,
    val confidence: Double,
    val candidates: List<MerchantCandidateScore>,
    val reason: String,
)

public interface MerchantResolver {
    public suspend fun resolve(descriptor: String, context: ResolutionContext): MerchantResolution
}

public data class ResolutionPolicy(
    val auto: Double = 0.80,
    val tentative: Double = 0.60,
    val margin: Double = 0.05,
) {
    init {
        require(
            auto.isFinite() &&
                tentative.isFinite() &&
                margin.isFinite() &&
                tentative > 0 &&
                auto in tentative..1.0 &&
                margin in 0.0..1.0
        )
    }
}

public object MerchantScoring {
    public fun score(
        lexical: Double,
        alias: Double,
        category: Double,
        location: Double?,
        history: Double,
    ): Double {
        require(
            listOf(lexical, alias, category, location ?: 0.0, history).all {
                it.isFinite() && it in 0.0..1.0
            }
        )
        return (45 * lexical + 25 * alias + 10 * category + 15 * (location ?: 0.0) + 5 * history) /
            100
    }

    public fun lexical(a: String, b: String): Double {
        require(a.length <= 512 && b.length <= 512)
        if (a.isEmpty() || b.isEmpty()) return 0.0
        var previous = IntArray(b.length + 1) { it }
        for (i in a.indices) {
            val current = IntArray(b.length + 1)
            current[0] = i + 1
            for (j in b.indices) current[j + 1] =
                min(
                    min(current[j] + 1, previous[j + 1] + 1),
                    previous[j] + if (a[i] == b[j]) 0 else 1,
                )
            previous = current
        }
        return 1.0 - previous[b.length].toDouble() / max(a.length, b.length)
    }
}

public class DeterministicMerchantResolver(
    private val repository: MerchantRepository,
    private val policy: ResolutionPolicy = ResolutionPolicy(),
) : MerchantResolver {
    override suspend fun resolve(
        descriptor: String,
        context: ResolutionContext,
    ): MerchantResolution {
        val normalized = MerchantNormalizer.normalize(descriptor)
        if (normalized.isEmpty())
            return MerchantResolution(
                normalized,
                ResolutionStatus.UNRESOLVED,
                null,
                0.0,
                emptyList(),
                "EMPTY_DESCRIPTOR",
            )
        val snapshot = repository.snapshot()
        val aliases = snapshot.aliases.groupBy { it.merchantId }
        val candidates =
            snapshot.merchants
                .map { merchant ->
                    val own = aliases[merchant.id].orEmpty()
                    val lexical =
                        (listOf(MerchantNormalizer.normalize(merchant.normalizedName)) +
                                own.map { it.normalizedAlias })
                            .maxOf { MerchantScoring.lexical(normalized, it) }
                    val alias = if (own.any { it.normalizedAlias == normalized }) 1.0 else 0.0
                    val requestedCategory = context.category?.let(MerchantNormalizer::normalize)
                    val merchantCategory = merchant.category?.let(MerchantNormalizer::normalize)
                    val category =
                        if (
                            !requestedCategory.isNullOrEmpty() &&
                                requestedCategory == merchantCategory
                        )
                            1.0
                        else 0.0
                    val location = context.location[merchant.id]
                    val history = context.history[merchant.id] ?: 0.0
                    MerchantCandidateScore(
                        merchant.id,
                        lexical,
                        alias,
                        category,
                        location,
                        history,
                        MerchantScoring.score(lexical, alias, category, location, history),
                    )
                }
                .sortedWith(
                    compareByDescending<MerchantCandidateScore> { it.finalScore }
                        .thenBy { it.merchantId }
                )
        val confirmed =
            snapshot.aliases.singleOrNull { it.normalizedAlias == normalized && it.userConfirmed }
        if (confirmed != null) {
            val merchant = snapshot.merchants.single { it.id == confirmed.merchantId }
            return MerchantResolution(
                normalized,
                ResolutionStatus.RESOLVED,
                merchant,
                1.0,
                candidates,
                "USER_CONFIRMED_ALIAS",
            )
        }
        val top = candidates.firstOrNull()
        val score = top?.finalScore ?: 0.0
        val close =
            candidates.getOrNull(1)?.let {
                score - it.finalScore < policy.margin || score == it.finalScore
            } ?: false
        val status =
            when {
                score < policy.tentative -> ResolutionStatus.UNRESOLVED
                close -> ResolutionStatus.AMBIGUOUS
                score >= policy.auto -> ResolutionStatus.RESOLVED
                else -> ResolutionStatus.TENTATIVE
            }
        val merchant =
            if (status == ResolutionStatus.RESOLVED)
                snapshot.merchants.single { it.id == top!!.merchantId }
            else null
        val reason =
            when (status) {
                ResolutionStatus.RESOLVED -> "SCORE_ABOVE_AUTO_THRESHOLD"
                ResolutionStatus.TENTATIVE -> "REQUIRES_CORROBORATION"
                ResolutionStatus.AMBIGUOUS -> "CANDIDATES_TOO_CLOSE"
                ResolutionStatus.UNRESOLVED -> "INSUFFICIENT_EVIDENCE"
            }
        return MerchantResolution(normalized, status, merchant, score, candidates, reason)
    }

    /** Only an explicit user choice may call this; automatic resolve never writes. */
    public suspend fun confirm(descriptor: String, merchantId: String) {
        val normalized = MerchantNormalizer.normalize(descriptor)
        require(normalized.isNotEmpty())
        repository.confirmAlias(normalized, merchantId)
    }
}
