package com.personalagent.domain.offers

import com.personalagent.domain.lifegraph.IntelligenceEntry

public data class MerchantPartner(
    val id: String,
    val merchantId: String,
    val displayName: String,
    val purpose: String,
    val demo: Boolean,
)

public data class MerchantLeadMatch(
    val partner: MerchantPartner,
    val reason: String,
    val suggestedSummary: String,
)

public object MerchantLeadMatcher {
    public fun match(
        entry: IntelligenceEntry,
        partner: MerchantPartner,
        sample: Boolean,
    ): MerchantLeadMatch? {
        if (partner.demo != sample || partner.merchantId != entry.merchant.id) return null
        if (LocalEvidence.check(entry, sample) != null) return null
        if (entry.relationship.features.eventCount365d < 4) return null
        return MerchantLeadMatch(
            partner,
            "Your local purchase history includes this merchant. Nothing is shared by matching.",
            "I have previously purchased from ${partner.displayName} and would like to hear about relevant offers.",
        )
    }
}
