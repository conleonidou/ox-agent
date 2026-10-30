package com.personalagent.android

import android.content.ActivityNotFoundException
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import com.personalagent.domain.agent.PhoneNumbers
import com.personalagent.platform.notifications.NotificationAccess
import com.personalagent.platform.sms.SmsPermissions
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
    private var pendingSmsNumber: String? = null
    private val smsPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val number = pendingSmsNumber
            pendingSmsNumber = null
            if (number != null && result.values.all { it }) intelligence.enableSms(number)
            else intelligence.smsUnavailable("Texts need permission to send and receive SMS.")
        }

    /** Validates first, so the system permission prompt only appears for a usable number. */
    private fun enableSms(number: String) {
        if (!SmsPermissions.supported(this)) {
            intelligence.smsUnavailable("This device can't send or receive texts.")
        } else if (PhoneNumbers.normalize(number) == null) {
            intelligence.smsUnavailable("Enter your own phone number, for example +357 99 123456.")
        } else if (SmsPermissions.granted(this)) {
            intelligence.enableSms(number)
        } else {
            pendingSmsNumber = number
            smsPermissions.launch(SmsPermissions.REQUIRED)
        }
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
                ::enableSms,
                intelligence::disableSms,
            )
        }
    }
}
