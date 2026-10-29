package com.personalagent.feature.relationshipdetail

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
import java.math.BigDecimal
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

@Composable
fun RelationshipDetailScreen(
    entry: IntelligenceEntry?,
    loading: Boolean,
    error: String?,
    sample: Boolean,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    modelSummary: String? = null,
) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            Modifier.widthIn(max = 760.dp).fillMaxSize(),
            contentPadding = PaddingValues(24.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            item { TextButton(onClick = onBack) { Text("Back to timeline") } }
            when {
                loading ->
                    item {
                        Text("Loading relationship…")
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                    }
                error != null ->
                    item {
                        Text(error)
                        Button(onClick = onRetry) { Text("Try again") }
                    }
                entry == null ->
                    item {
                        Text(
                            "Relationship unavailable",
                            style = MaterialTheme.typography.headlineMedium,
                        )
                        Text(
                            "Its supporting evidence may have been removed. Return to your memory to see current relationships."
                        )
                    }
                else -> {
                    val r = entry.relationship
                    val f = r.features
                    val analysis = entry.analysis()
                    item {
                        if (sample)
                            Text(
                                "FICTIONAL SAMPLE · 27 MARCH 2026",
                                style = MaterialTheme.typography.labelSmall,
                            )
                        Text(
                            entry.merchant.displayName,
                            style = MaterialTheme.typography.headlineLarge,
                        )
                        Text(
                            "${typeLabel(r.relationshipType)} · ${stateLabel(r.state)}",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            "Evaluated ${date(r.updatedAt)}",
                            Modifier.padding(top = 12.dp),
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                    if (modelSummary != null)
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    "Plain-language summary",
                                    style = MaterialTheme.typography.titleMedium,
                                )
                                Text(modelSummary)
                                Text(
                                    "Written by a local model from the facts on this page. It may be imperfect; the explanation below is authoritative.",
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    item {
                        Surface(
                            color = MaterialTheme.colorScheme.secondaryContainer,
                            shape = MaterialTheme.shapes.medium,
                        ) {
                            Column(
                                Modifier.fillMaxWidth().padding(20.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text(
                                    "Why this conclusion?",
                                    style = MaterialTheme.typography.titleLarge,
                                )
                                Text(entry.explanation())
                                entry.negativeEvent?.let { n ->
                                    Text(
                                        "Expected purchase not observed",
                                        style = MaterialTheme.typography.titleMedium,
                                    )
                                    Text(
                                        "Due by ${date(n.expectedAt)} · ${n.severity.name.lowercase(Locale.UK)} deviation"
                                    )
                                }
                                Text(
                                    "A missing observation does not prove that you made no purchase. Purchases alone do not establish a physical visit.",
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Pattern details", style = MaterialTheme.typography.titleLarge)
                            Text(
                                "Purchases · 30 days: ${f.eventCount30d} · 90 days: ${f.eventCount90d} · 365 days: ${f.eventCount365d}"
                            )
                            Text("Usual interval: ${interval(analysis?.expectedIntervalHours)}")
                            Text("Median gap: ${interval(f.medianIntervalHours)}")
                            Text("Median gap deviation: ${interval(f.intervalMadHours)}")
                            Text(
                                "Gap variance: ${analysis?.intervalVarianceHoursSquared?.let { number(it) + " hours²" } ?: "Not established"}"
                            )
                            Text(
                                "Most frequent day: ${f.dominantDayOfWeek?.let { DayOfWeek.of(it).getDisplayName(TextStyle.FULL, Locale.UK) } ?: "No dominant day"} (UTC)"
                            )
                            Text("Regularity score: ${confidence(f.regularityScore)}")
                            Text(
                                "Confidence: ${confidence(r.confidence)} · heuristic, not a probability"
                            )
                            Text("First interaction: ${date(r.firstSeenAt)}")
                            Text("Last interaction: ${date(r.lastSeenAt)}")
                            Text("Gap at evaluation: ${entry.recency()}")
                        }
                    }
                    item {
                        HorizontalDivider()
                        Text(
                            "Supporting observations",
                            Modifier.padding(top = 20.dp),
                            style = MaterialTheme.typography.titleLarge,
                        )
                        Text(
                            "${entry.observations.size} local records · newest first. Each purchase below links to its source.",
                            Modifier.padding(top = 8.dp),
                        )
                    }
                    items(
                        entry.events
                            .filter { it.observationIds.any(r.observationIds::contains) }
                            .sortedWith(
                                compareByDescending<com.personalagent.core.model.MerchantEvent> {
                                        it.occurredAt
                                    }
                                    .thenBy { it.id }
                            ),
                        key = { it.id },
                    ) { event ->
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                date(event.occurredAt),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Text(
                                "Purchase · ${event.currency.orEmpty()} ${event.amountMinor?.let { BigDecimal.valueOf(it, 2).toPlainString() } ?: "Amount unknown"}",
                                style = MaterialTheme.typography.titleMedium,
                            )
                            entry.observations
                                .filter { it.candidate.id in event.observationIds }
                                .forEach { observation ->
                                    val source = observation.candidate
                                    Text(
                                        source.normalized["merchant_descriptor"]
                                            ?: entry.merchant.displayName
                                    )
                                    Text(
                                        "Source: ${source.source.name.lowercase(Locale.UK)} · ${source.sourcePackage ?: "No source app"}",
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                    Text(
                                        "Observation: ${source.id}",
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                    Text(
                                        "Extraction confidence: ${confidence(source.confidence)}",
                                        style = MaterialTheme.typography.bodySmall,
                                    )
                                }
                            HorizontalDivider(Modifier.padding(top = 8.dp))
                        }
                    }
                }
            }
        }
    }
}
