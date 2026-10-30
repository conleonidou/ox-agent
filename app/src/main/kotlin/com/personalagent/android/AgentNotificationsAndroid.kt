package com.personalagent.android

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.edit
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.work.*
import com.personalagent.domain.agent.AgentMessage
import com.personalagent.domain.agent.AgentRole
import com.personalagent.domain.agent.MessagePoster
import com.personalagent.domain.agent.NotificationOptIn
import dagger.hilt.android.qualifiers.ApplicationContext
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** The user's explicit opt-in to agent notifications, kept in app-private preferences. */
@Singleton
class AgentNotificationPrefs @Inject constructor(@ApplicationContext context: Context) {
    private val prefs = context.getSharedPreferences("agent-notifications", Context.MODE_PRIVATE)

    fun enabledSince(): Instant? =
        prefs.getLong(KEY, -1).takeIf { it >= 0 }?.let(Instant::ofEpochMilli)

    fun enable(at: Instant) = prefs.edit { putLong(KEY, at.toEpochMilli()) }

    fun disable() = prefs.edit { remove(KEY) }

    /** Personal memory: only messages written after the opt-in are shown. */
    val personal = NotificationOptIn { enabledSince() }

    /** The fictional debug sample has a fixed past clock, so all its messages qualify. */
    val sample = NotificationOptIn { enabledSince()?.let { Instant.EPOCH } }

    private companion object {
        const val KEY = "enabledSinceMillis"
    }
}

/**
 * Renders the agent conversation as one MessagingStyle notification from "OX Agent", with an inline
 * reply and a long-lived conversation shortcut. The notification is private: on a secure lock
 * screen Android shows the content-free public version when the user hides sensitive notifications
 * system-wide, and the full thread otherwise (the owner chose to follow the phone's setting).
 */
class AgentNotificationPoster(private val context: Context, private val sample: Boolean) :
    MessagePoster {
    private val agent =
        Person.Builder()
            .setName(if (sample) "OX Agent (sample)" else "OX Agent")
            .setKey(if (sample) "ox-agent-sample" else "ox-agent")
            .setIcon(IconCompat.createWithResource(context, R.drawable.ic_agent))
            .setBot(true)
            .build()
    private val you = Person.Builder().setName("You").setKey("you").build()

    override suspend fun post(thread: List<AgentMessage>, newest: AgentMessage) {
        val manager = NotificationManagerCompat.from(context)
        check(allowed(context) && manager.areNotificationsEnabled()) { "Notifications are off" }
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(channel, NotificationManagerCompat.IMPORTANCE_HIGH)
                .setName(if (sample) "OX Agent sample (fictional)" else "Messages from OX Agent")
                .setDescription("Routine changes, weekly summaries and answers to your questions")
                .build()
        )
        ShortcutManagerCompat.pushDynamicShortcut(
            context,
            ShortcutInfoCompat.Builder(context, shortcut)
                .setShortLabel(agent.name ?: "OX Agent")
                .setLongLived(true)
                .setPerson(agent)
                .setIcon(IconCompat.createWithResource(context, R.drawable.ic_agent))
                .setIntent(openChat(context, sample).setAction(Intent.ACTION_VIEW))
                .build(),
        )
        val style = NotificationCompat.MessagingStyle(you)
        thread.forEach {
            style.addMessage(
                it.text,
                it.createdAt.toEpochMilli(),
                if (it.role == AgentRole.AGENT) agent else null,
            )
        }
        val hidden =
            NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_agent)
                .setContentTitle("OX Agent")
                .setContentText("New message from OX Agent")
                .build()
        val notification =
            NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_agent)
                .setStyle(style)
                .setShortcutId(shortcut)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(hidden)
                .setOnlyAlertOnce(false)
                .setAutoCancel(true)
                .setContentIntent(
                    PendingIntent.getActivity(
                        context,
                        if (sample) 2 else 1,
                        openChat(context, sample),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    )
                )
                .addAction(replyAction())
                .build()
        // Re-checked right before posting: the user can revoke the permission at any time.
        if (
            Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                    PackageManager.PERMISSION_GRANTED
        ) {
            error("Notification permission revoked")
        }
        manager.notify(if (sample) SAMPLE_ID else PERSONAL_ID, notification)
    }

    private fun replyAction(): NotificationCompat.Action {
        val input = RemoteInput.Builder(KEY_REPLY).setLabel("Ask OX Agent").build()
        // Mutable so the system can attach the typed reply; explicit, non-exported receiver.
        val intent =
            PendingIntent.getBroadcast(
                context,
                if (sample) 2 else 1,
                Intent(context, AgentReplyReceiver::class.java).putExtra(EXTRA_SAMPLE, sample),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
        return NotificationCompat.Action.Builder(R.drawable.ic_stat_agent, "Reply", intent)
            .addRemoteInput(input)
            .setAllowGeneratedReplies(false)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .build()
    }

    private val channel = if (sample) "agent-sample" else "agent-messages"
    private val shortcut = if (sample) "ox-agent-sample" else "ox-agent"

    companion object {
        const val KEY_REPLY = "reply"
        const val EXTRA_SAMPLE = "sample"
        const val EXTRA_OPEN_CHAT = "openChat"
        const val PERSONAL_ID = 1001
        const val SAMPLE_ID = 1002

        fun allowed(context: Context): Boolean =
            Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED

        fun openChat(context: Context, sample: Boolean): Intent =
            Intent(context, MainActivity::class.java)
                .putExtra(EXTRA_OPEN_CHAT, true)
                .putExtra(EXTRA_SAMPLE, sample)
                .addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
    }
}

/** Not exported: reachable only through the app's own reply PendingIntent. */
class AgentReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val text =
            RemoteInput.getResultsFromIntent(intent)
                ?.getCharSequence(AgentNotificationPoster.KEY_REPLY)
                ?.toString()
                ?.take(2000)
        if (text.isNullOrBlank()) return
        WorkManager.getInstance(context)
            .enqueue(
                OneTimeWorkRequestBuilder<AgentReplyWorker>()
                    .setInputData(
                        workDataOf(
                            AgentReplyWorker.TEXT to text,
                            AgentReplyWorker.SAMPLE to
                                intent.getBooleanExtra(AgentNotificationPoster.EXTRA_SAMPLE, false),
                        )
                    )
                    .build()
            )
    }
}
