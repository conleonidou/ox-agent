package com.personalagent.feature.privacycenter

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@Composable
fun PrivacyCenterScreen(
    onBack: () -> Unit,
    smsNumber: String? = null,
    smsMessage: String? = null,
    onEnableSms: (String) -> Unit = {},
    onDisableSms: () -> Unit = {},
) {
    var number by rememberSaveable { mutableStateOf("") }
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
        Text("Texts from your agent", style = MaterialTheme.typography.titleLarge)
        Text(
            "Off unless you turn it on. Your agent texts your own number when a routine changes and with a weekly summary, one merchant per message, and answers questions you text back. Your mobile carrier can read these messages and they may cost money. Reply STOP or turn it off here at any time.",
            style = MaterialTheme.typography.bodyMedium,
        )
        if (smsNumber != null) {
            Text("On · texting ${masked(smsNumber)}", style = MaterialTheme.typography.titleMedium)
            OutlinedButton(onClick = onDisableSms) { Text("Turn off texts") }
        } else {
            OutlinedTextField(
                value = number,
                onValueChange = { if (it.length <= 24) number = it },
                label = { Text("Your phone number") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Button(onClick = { onEnableSms(number) }, enabled = number.isNotBlank()) {
                Text("Turn on texts")
            }
        }
        smsMessage?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        Button(onClick = onBack) { Text("Back to timeline") }
    }
}

private fun masked(number: String) = "•••• " + number.takeLast(4)
