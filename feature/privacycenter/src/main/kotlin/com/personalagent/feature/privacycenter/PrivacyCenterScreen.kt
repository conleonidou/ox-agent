package com.personalagent.feature.privacycenter

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun PrivacyCenterScreen(
    onBack: () -> Unit,
    notificationsOn: Boolean = false,
    notificationsMessage: String? = null,
    onEnableNotifications: () -> Unit = {},
    onDisableNotifications: () -> Unit = {},
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Privacy Center", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Live Cyprus bank formats are awaiting validation. Notification access can be managed from Data sources. Relationships and supporting observations stay on this device. Release builds have no Internet permission; debug builds may reach a local model on your computer only. Sample purchases are kept separate from personal memory. Reviewed lead opt-ins are encrypted and stored locally; nothing is sent. Withdrawing an opt-in removes its stored summary.",
            style = MaterialTheme.typography.bodyLarge,
        )
        HorizontalDivider()
        Text("Agent notifications", style = MaterialTheme.typography.titleLarge)
        Text(
            "Off unless you turn it on. OX Agent messages you in your notifications when a routine changes and with a weekly summary, and you can reply right from the notification. Messages are created and shown on this phone only. On the lock screen, Android follows your phone's sensitive-notifications setting: turn off \"Sensitive notifications\" (Settings › Notifications) to see only \"New message from OX Agent\" there.",
            style = MaterialTheme.typography.bodyMedium,
        )
        if (notificationsOn) {
            Text("On", style = MaterialTheme.typography.titleMedium)
            OutlinedButton(onClick = onDisableNotifications) { Text("Turn off notifications") }
        } else {
            Button(onClick = onEnableNotifications) { Text("Turn on notifications") }
        }
        notificationsMessage?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        Button(onClick = onBack) { Text("Back to timeline") }
    }
}
