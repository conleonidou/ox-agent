package com.personalagent.feature.debuglab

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

/** PR-001 presentation shell. No collection, storage, or intelligence runs here. */
@Composable
fun DebugLabScreen(onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("Debug Lab", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Fixture replay is not implemented in PR-001.",
            style = MaterialTheme.typography.bodyLarge,
        )
        Button(onClick = onBack) { Text("Back to timeline") }
    }
}
