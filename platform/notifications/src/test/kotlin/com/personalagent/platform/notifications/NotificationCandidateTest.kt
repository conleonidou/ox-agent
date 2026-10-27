package com.personalagent.platform.notifications

import android.app.Notification
import android.service.notification.StatusBarNotification
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NotificationCandidateTest {
    @Test
    fun onlyBoundedIndividualNotificationsFromAllowedPackagesAreCopied() {
        val n = Notification().apply { extras.putCharSequence(Notification.EXTRA_TEXT, "purchase") }
        val sbn =
            StatusBarNotification(
                "test.bank",
                "test.bank",
                1,
                null,
                10000,
                0,
                0,
                n,
                android.os.Process.myUserHandle(),
                1000,
            )
        assertNull(NotificationCandidate.copy(sbn, emptySet()))
        assertEquals("purchase", NotificationCandidate.copy(sbn, setOf("test.bank"))!!.text)
        n.flags = Notification.FLAG_GROUP_SUMMARY
        assertNull(NotificationCandidate.copy(sbn, setOf("test.bank")))
        n.flags = Notification.FLAG_ONGOING_EVENT
        assertNull(NotificationCandidate.copy(sbn, setOf("test.bank")))
        n.flags = 0
        n.extras.putCharSequence(Notification.EXTRA_TEXT, "x".repeat(4097))
        assertNull(NotificationCandidate.copy(sbn, setOf("test.bank")))
    }
}
