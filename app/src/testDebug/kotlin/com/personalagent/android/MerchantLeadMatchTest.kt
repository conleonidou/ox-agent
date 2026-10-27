package com.personalagent.android

import android.content.ComponentName
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import com.personalagent.domain.offers.MerchantLeadMatcher
import com.personalagent.domain.offers.MerchantPartner
import com.personalagent.platform.notifications.PersonalAgentNotificationListener
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MerchantLeadMatchTest {
    @Test
    fun matchingRequiresCorrectRecipientEvidenceConfidenceAndSampleBoundary() = runBlocking {
        val demo = DemoController(ApplicationProvider.getApplicationContext())
        demo.load()
        val entry = demo.repository.observe().first().single()
        val partner =
            MerchantPartner("demo", entry.merchant.id, "Coffee Lab", "Relevant coffee offers", true)
        assertNotNull(
            "confidence=${entry.relationship.confidence}; count=${entry.relationship.features.eventCount365d}; sources=${entry.observations.size}; provenance=${entry.relationship.observationIds.size}",
            MerchantLeadMatcher.match(entry, partner, true),
        )
        assertNull(MerchantLeadMatcher.match(entry, partner.copy(merchantId = "other"), true))
        assertNull(MerchantLeadMatcher.match(entry, partner, false))
        assertNull(MerchantLeadMatcher.match(entry.copy(observations = emptyList()), partner, true))
        assertNull(
            MerchantLeadMatcher.match(
                entry.copy(relationship = entry.relationship.copy(confidence = .79)),
                partner,
                true,
            )
        )
        assertNull(leadMatch(entry, false))
    }

    @Test
    fun mergedListenerRequiresSystemBindingAndIsNotExported() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val service =
            context.packageManager.getServiceInfo(
                ComponentName(context, PersonalAgentNotificationListener::class.java),
                PackageManager.GET_META_DATA,
            )
        assertEquals("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE", service.permission)
        assertFalse(service.exported)
    }
}
