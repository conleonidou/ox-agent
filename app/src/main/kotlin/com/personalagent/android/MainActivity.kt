package com.personalagent.android

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import com.personalagent.platform.notifications.NotificationAccess
import dagger.hilt.android.AndroidEntryPoint
import java.time.Clock
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    @Inject lateinit var clock: Clock
    private var notificationAccess by mutableStateOf(false)

    override fun onResume() {
        super.onResume()
        notificationAccess = NotificationAccess.granted(this)
    }

    private fun openAccessSettings() {
        try {
            startActivity(NotificationAccess.settingsIntent())
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(
                    this,
                    "Notification settings are unavailable on this device",
                    Toast.LENGTH_LONG,
                )
                .show()
        }
    }

    private val intelligence: IntelligenceViewModel by viewModels()
    private val notificationPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) intelligence.enableNotifications()
            else intelligence.notificationsUnavailable("Notifications need your permission.")
        }

    /** Android 13+ asks for the runtime permission; older versions rely on the system switch. */
    private fun enableNotifications() {
        when {
            Build.VERSION.SDK_INT >= 33 && !AgentNotificationPoster.allowed(this) ->
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            !NotificationManagerCompat.from(this).areNotificationsEnabled() ->
                intelligence.notificationsUnavailable(
                    "Notifications are turned off for this app in system settings."
                )
            else -> intelligence.enableNotifications()
        }
    }

    private fun disableNotifications() {
        intelligence.disableNotifications()
        NotificationManagerCompat.from(this).run {
            cancel(AgentNotificationPoster.PERSONAL_ID)
            cancel(AgentNotificationPoster.SAMPLE_ID)
        }
    }

    /** Tapping an agent notification opens its conversation (the sample's, for sample ones). */
    private fun openChatFrom(intent: Intent?) {
        if (intent?.getBooleanExtra(AgentNotificationPoster.EXTRA_OPEN_CHAT, false) != true) return
        intent.removeExtra(AgentNotificationPoster.EXTRA_OPEN_CHAT)
        if (intent.getBooleanExtra(AgentNotificationPoster.EXTRA_SAMPLE, false)) {
            intelligence.loadSample()
        } else if (intelligence.state.value.sample) {
            intelligence.showPersonal()
        }
        navigation.navigate("messages") { launchSingleTop = true }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openChatFrom(intent)
    }

    internal lateinit var navigation: NavHostController
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            navigation = rememberNavController()
            val state by intelligence.state.collectAsStateWithLifecycle()
            PersonalAgentApp(
                navigation,
                state,
                intelligence.sampleAvailable,
                intelligence::loadSample,
                intelligence::showPersonal,
                intelligence::retry,
                notificationAccess,
                ::openAccessSettings,
                intelligence::optIn,
                intelligence::withdraw,
                intelligence::requestSummary,
                intelligence::refreshAgent,
                intelligence::ask,
                ::enableNotifications,
                ::disableNotifications,
            )
            androidx.compose.runtime.LaunchedEffect(Unit) { openChatFrom(intent) }
        }
    }
}
