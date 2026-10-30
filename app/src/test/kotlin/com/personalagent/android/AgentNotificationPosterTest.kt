package com.personalagent.android

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import com.personalagent.domain.agent.AgentMessage
import com.personalagent.domain.agent.AgentMessageKind
import com.personalagent.domain.agent.AgentRole
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class AgentNotificationPosterTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private val at = Instant.parse("2026-10-30T09:00:00Z")
    private val thread =
        listOf(
            AgentMessage(
                "1",
                AgentRole.AGENT,
                AgentMessageKind.NUDGE,
                "It's been 35 days.",
                "m",
                "t",
                false,
                at,
            ),
            AgentMessage(
                "2",
                AgentRole.USER,
                AgentMessageKind.QUESTION,
                "Why?",
                null,
                null,
                false,
                at,
            ),
            AgentMessage(
                "3",
                AgentRole.AGENT,
                AgentMessageKind.ANSWER,
                "You usually go weekly.",
                "m",
                null,
                false,
                at,
            ),
        )

    @Test
    fun postsAPrivateConversationWithInlineReply() = runBlocking {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        AgentNotificationPoster(context, sample = false).post(thread, thread.last())
        val manager = context.getSystemService(NotificationManager::class.java)
        val posted: Notification =
            shadowOf(manager).getNotification(AgentNotificationPoster.PERSONAL_ID)
        assertEquals("agent-messages", posted.channelId)
        assertEquals(Notification.VISIBILITY_PRIVATE, posted.visibility)
        assertEquals(
            "New message from OX Agent",
            posted.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT),
        )
        assertFalse(posted.publicVersion.extras.toString().contains("35 days"))
        val style =
            NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(posted)!!
        assertEquals(
            listOf("It's been 35 days.", "Why?", "You usually go weekly."),
            style.messages.map { it.text.toString() },
        )
        assertEquals("OX Agent", style.messages.first().person?.name)
        assertNull(style.messages[1].person)
        val reply = posted.actions.single()
        assertEquals("Reply", reply.title)
        assertEquals(AgentNotificationPoster.KEY_REPLY, reply.remoteInputs.single().resultKey)
        assertEquals("ox-agent", posted.shortcutId)
    }

    @Test
    fun refusesWithoutPermissionSoDeliveryRetriesLater() {
        shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertThrows(IllegalStateException::class.java) {
            runBlocking {
                AgentNotificationPoster(context, sample = false).post(thread, thread.last())
            }
        }
    }

    @Test
    fun sampleUsesItsOwnLabelledChannel() = runBlocking {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        AgentNotificationPoster(context, sample = true).post(thread, thread.last())
        val manager = context.getSystemService(NotificationManager::class.java)
        val posted = shadowOf(manager).getNotification(AgentNotificationPoster.SAMPLE_ID)
        assertEquals("agent-sample", posted.channelId)
        assertEquals(
            "OX Agent sample (fictional)",
            manager.getNotificationChannel("agent-sample").name,
        )
    }
}
