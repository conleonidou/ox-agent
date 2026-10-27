package com.personalagent.feature.onboarding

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

/** Permission-free introduction to local memory. */
@Composable
fun OnboardingScreen(onContinue: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Your memory, on your device", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Personal Agent keeps your purchase patterns and their supporting observations on this device. No personal data sources are connected yet.",
            style = MaterialTheme.typography.bodyLarge,
        )
        Button(onClick = onContinue) { Text("Continue") }
    }
}
