package com.personalagent.core.ui

import com.personalagent.core.model.*
import com.personalagent.domain.habits.RelationshipEngine
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

fun date(value: Instant): String =
    DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm 'UTC'", Locale.UK)
        .withZone(ZoneOffset.UTC)
        .format(value)

fun number(value: Double): String =
    if (value == value.toLong().toDouble()) value.toLong().toString()
    else String.format(Locale.UK, "%.1f", value)

fun interval(hours: Double?): String =
    when {
        hours == null -> "Not established"
        hours < 24 -> "${number(hours)} hours"
        else -> "${number(hours / 24)} days"
    }

fun confidence(value: Double): String = "${(value * 100).roundToInt()}%"

fun stateLabel(state: RelationshipState): String =
    state.name.lowercase(Locale.UK).replace('_', ' ').replaceFirstChar { it.titlecase(Locale.UK) }

fun typeLabel(type: RelationshipType): String =
    when (type) {
        RelationshipType.REGULAR -> "Regular customer"
        else ->
            type.name.lowercase(Locale.UK).replace('_', ' ').replaceFirstChar {
                it.titlecase(Locale.UK)
            }
    }

fun IntelligenceEntry.analysis() =
    RelationshipEngine(Clock.fixed(relationship.updatedAt, ZoneOffset.UTC))
        .evaluate(merchant.id, events)

fun IntelligenceEntry.recency(): String =
    "${number(Duration.between(relationship.lastSeenAt, relationship.updatedAt).seconds / 86400.0)} days"

fun IntelligenceEntry.explanation(): String {
    val a = analysis() ?: return "There is not enough active evidence to explain a routine."
    val base =
        "${relationship.observationIds.size} supporting observations. Last observed purchase ${recency()} before this evaluation."
    val cadence =
        a.expectedIntervalHours
            ?: return "$base A regular purchase pattern has not been established."
    val rule =
        when (relationship.state) {
            RelationshipState.AT_RISK ->
                "The gap has reached the at-risk threshold of ${interval(a.riskAfterHours)}."
            RelationshipState.LAPSED ->
                "The gap has reached the lapse threshold of ${interval(a.lapseAfterHours)}."
            RelationshipState.DORMANT -> "The gap has exceeded the lapse threshold plus 180 days."
            else ->
                "The latest purchase is within the at-risk threshold of ${interval(a.riskAfterHours)}."
        }
    return "$base The learned interval is ${interval(cadence)}. $rule"
}
