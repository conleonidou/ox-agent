package com.personalagent.feature.privacycenter

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Current local-only data boundaries; collection settings arrive in a later slice. */
@Composable
fun PrivacyCenterScreen(onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Privacy Center", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Live Cyprus bank formats are awaiting validation. Notification access can be managed from Data sources. Relationships and supporting observations stay on this device. This app has no Internet permission. Sample purchases are kept separate from personal memory. Reviewed lead opt-ins are encrypted and stored locally; nothing is sent. Withdrawing an opt-in removes its stored summary.",
            style = MaterialTheme.typography.bodyLarge,
        )
        Button(onClick = onBack) { Text("Back to timeline") }
    }
}
