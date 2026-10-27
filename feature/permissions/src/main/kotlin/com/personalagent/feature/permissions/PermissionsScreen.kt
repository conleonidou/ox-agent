package com.personalagent.feature.permissions

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun PermissionsScreen(accessGranted: Boolean, onOpenSettings: () -> Unit, onContinue: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Data sources", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Notification access: ${if(accessGranted) "On" else "Off"}",
            style = MaterialTheme.typography.titleMedium,
        )
        Text(
            "Android notification access can expose notifications from your apps. Personal Agent filters source apps before reading purchase fields, keeps supported purchases on this device, and discards unrelated notifications. Grant access only if you want this collection."
        )
        Text("Cyprus sources", style = MaterialTheme.typography.titleLarge)
        Text(
            "Eurobank, Alpha Bank, Revolut and Bank of Cyprus are planned. Their purchase formats are awaiting validation; live ingestion from these apps is currently disabled. Only fictional test-bank formats are enabled in debug builds."
        )
        Button(onClick = onOpenSettings) {
            Text(
                if (accessGranted) "Manage notification access"
                else "Open notification access settings"
            )
        }
        Text(
            "You can revoke access in Android settings at any time. Merchant lead sharing always requires its own review and opt-in."
        )
        OutlinedButton(onClick = onContinue) {
            Text(if (accessGranted) "Continue" else "Continue without access")
        }
    }
}
