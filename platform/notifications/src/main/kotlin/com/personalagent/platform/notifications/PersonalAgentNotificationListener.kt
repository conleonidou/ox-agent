package com.personalagent.platform.notifications

import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.personalagent.domain.transactions.NotificationEnvelope
import java.time.Instant
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel

interface NotificationRuntime {
    val allowedPackages: Set<String>

    suspend fun ingest(envelope: NotificationEnvelope)
}

interface NotificationRuntimeOwner {
    val notificationRuntime: NotificationRuntime
}

object NotificationAccess {
    fun granted(context: Context): Boolean =
        try {
            val component = ComponentName(context, PersonalAgentNotificationListener::class.java)
            if (Build.VERSION.SDK_INT >= 27)
                context
                    .getSystemService(NotificationManager::class.java)
                    .isNotificationListenerAccessGranted(component)
            else
                Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
                    .orEmpty()
                    .split(':')
                    .mapNotNull(ComponentName::unflattenFromString)
                    .contains(component)
        } catch (_: SecurityException) {
            false
        }

    fun settingsIntent(): Intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
}

object NotificationCandidate {
    fun copy(sbn: StatusBarNotification, allowedPackages: Set<String>): NotificationEnvelope? {
        if (sbn.packageName !in allowedPackages) return null
        val n = sbn.notification
        if (n.flags and (Notification.FLAG_GROUP_SUMMARY or Notification.FLAG_ONGOING_EVENT) != 0)
            return null
        fun field(key: String): String? {
            val value = n.extras.getCharSequence(key) ?: return null
            require(value.length <= 4096)
            return value.toString()
        }
        return try {
            NotificationEnvelope(
                sbn.packageName,
                Instant.ofEpochMilli(sbn.postTime),
                field(Notification.EXTRA_TITLE),
                field(Notification.EXTRA_TEXT),
                field(Notification.EXTRA_SUB_TEXT),
                n.category,
            )
        } catch (_: RuntimeException) {
            null
        }
    }
}

class PersonalAgentNotificationListener : NotificationListenerService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val queue = Channel<NotificationEnvelope>(64)
    private val runtime
        get() = (application as NotificationRuntimeOwner).notificationRuntime

    override fun onCreate() {
        super.onCreate()
        scope.launch {
            for (candidate in queue) {
                try {
                    if (NotificationAccess.granted(this@PersonalAgentNotificationListener))
                        runtime.ingest(candidate)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    /* No raw notification or exception logging. */
                }
            }
        }
    }

    override fun onListenerConnected() {
        try {
            activeNotifications.orEmpty().forEach(::onNotificationPosted)
        } catch (_: SecurityException) {}
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (!NotificationAccess.granted(this)) return
        NotificationCandidate.copy(sbn, runtime.allowedPackages)?.let { queue.trySend(it) }
    }

    override fun onDestroy() {
        queue.cancel()
        scope.cancel()
        super.onDestroy()
    }
}
