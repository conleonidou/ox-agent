package com.personalagent.feature.timeline

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.personalagent.core.ui.*
import com.personalagent.domain.lifegraph.IntelligenceEntry

@Composable
fun TimelineScreen(
    entries: List<IntelligenceEntry>,
    loading: Boolean,
    error: String?,
    sample: Boolean,
    sampleAvailable: Boolean,
    onLoadSample: () -> Unit,
    onShowPersonal: () -> Unit,
    onRetry: () -> Unit,
    onOpenMerchant: (String) -> Unit,
    leadMerchantIds: Set<String>,
    onReviewLead: (String) -> Unit,
    onOpenPermissions: () -> Unit,
    onOpenPrivacy: () -> Unit,
    onOpenMessages: () -> Unit = {},
) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            Modifier.widthIn(max = 760.dp).fillMaxSize(),
            contentPadding = PaddingValues(24.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            item {
                Text(
                    "LOCAL MEMORY",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Spacer(Modifier.height(12.dp))
                Text("What My Agent Knows", style = MaterialTheme.typography.headlineLarge)
                Spacer(Modifier.height(12.dp))
                Text(
                    "Your purchases, patterns and the evidence behind them.",
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            item {
                Button(onClick = onOpenMessages, modifier = Modifier.fillMaxWidth()) {
                    Text("Message your agent")
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = onOpenPermissions, modifier = Modifier.weight(1f)) {
                        Text("Data sources")
                    }
                    TextButton(onClick = onOpenPrivacy, modifier = Modifier.weight(1f)) {
                        Text("Privacy Center")
                    }
                }
            }
            if (sample)
                item {
                    Surface(
                        color = MaterialTheme.colorScheme.secondaryContainer,
                        shape = MaterialTheme.shapes.medium,
                    ) {
                        Column(
                            Modifier.fillMaxWidth().padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text("Coffee Lab sample", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "Fictional purchases · evaluated 27 March 2026. Kept separate from your personal memory."
                            )
                            TextButton(onClick = onShowPersonal) { Text("Back to my memory") }
                        }
                    }
                }
            when {
                loading ->
                    item {
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text("Loading local memory…", Modifier.padding(top = 12.dp))
                    }
                error != null ->
                    item {
                        Text(error)
                        Button(onClick = onRetry) { Text("Try again") }
                    }
                entries.isEmpty() ->
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(
                                "No relationships yet",
                                style = MaterialTheme.typography.titleLarge,
                            )
                            Text(
                                "Relationships appear here when local purchase observations are available."
                            )
                            if (sampleAvailable && !sample)
                                Button(onClick = onLoadSample) { Text("Explore Coffee Lab sample") }
                        }
                    }
            }
            items(entries, key = { it.merchant.id }) { entry ->
                val analysis = remember(entry) { entry.analysis() }
                Card(
                    onClick = { onOpenMerchant(entry.merchant.id) },
                    colors =
                        CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(
                        Modifier.fillMaxWidth().padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            entry.merchant.displayName,
                            style = MaterialTheme.typography.headlineMedium,
                        )
                        Text(
                            "${typeLabel(entry.relationship.relationshipType)} · ${stateLabel(entry.relationship.state)}",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        HorizontalDivider()
                        Text(
                            "${entry.relationship.features.eventCount90d} purchases in the last 90 days",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text("Last interaction: ${date(entry.relationship.lastSeenAt)}")
                        Text("Gap at evaluation: ${entry.recency()}")
                        Text("Usual interval: ${interval(analysis?.expectedIntervalHours)}")
                        Text("Confidence: ${confidence(entry.relationship.confidence)} · heuristic")
                        Text(
                            "Evaluated ${date(entry.relationship.updatedAt)}",
                            style = MaterialTheme.typography.labelSmall,
                        )
                        Text(
                            "Why this conclusion? →",
                            color = MaterialTheme.colorScheme.primary,
                            style = MaterialTheme.typography.labelLarge,
                        )
                    }
                }
            }
            if (leadMerchantIds.isNotEmpty())
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Merchant matches", style = MaterialTheme.typography.titleLarge)
                        Text(
                            "Review a personalized summary before opting in. Matching never shares your information."
                        )
                        entries
                            .filter { it.merchant.id in leadMerchantIds }
                            .forEach { entry ->
                                OutlinedButton(onClick = { onReviewLead(entry.merchant.id) }) {
                                    Text("Review lead for ${entry.merchant.displayName}")
                                }
                            }
                    }
                }
            if (entries.isNotEmpty() && sampleAvailable && !sample)
                item {
                    OutlinedButton(onClick = onLoadSample) { Text("Explore Coffee Lab sample") }
                }
        }
    }
}
