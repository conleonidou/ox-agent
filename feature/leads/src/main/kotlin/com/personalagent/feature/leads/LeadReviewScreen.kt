package com.personalagent.feature.leads

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.personalagent.domain.offers.MerchantLeadMatch
import com.personalagent.domain.privacy.*

@Composable
fun LeadReviewScreen(
    match: MerchantLeadMatch?,
    consents: List<LeadConsent>,
    busy: Boolean,
    message: String?,
    onOptIn: (String, String) -> Unit,
    onWithdraw: (String) -> Unit,
    onBack: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        TextButton(onClick = onBack) { Text("Back to my memory") }
        if (match == null) {
            Text("Match no longer available", style = MaterialTheme.typography.headlineMedium)
            Text("The supporting relationship or recipient may have changed.")
            return@Column
        }
        val partner = match.partner
        val active =
            consents.firstOrNull {
                it.recipientId == partner.id &&
                    it.merchantId == partner.merchantId &&
                    it.revokedAt == null
            }
        var summary by
            remember(partner.id, active?.id) {
                mutableStateOf(active?.summary ?: match.suggestedSummary)
            }
        Text("Review your lead", style = MaterialTheme.typography.headlineLarge)
        Text("Recipient: ${partner.displayName}", style = MaterialTheme.typography.titleLarge)
        Text("Purpose: ${partner.purpose}")
        Text(match.reason)
        Surface(
            color = MaterialTheme.colorScheme.secondaryContainer,
            shape = MaterialTheme.shapes.medium,
        ) {
            Text(
                "Local preview only. ${if(partner.demo) "This is a fictional partner. " else ""}No merchant delivery service is connected. Opting in records your choice on this device; it does not send a lead or authorize future automatic delivery.",
                Modifier.padding(16.dp),
            )
        }
        OutlinedTextField(
            value = summary,
            onValueChange = { if (it.length <= 1000) summary = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Summary to review") },
            minLines = 4,
            supportingText = {
                Text(
                    "${summary.length}/1000 characters · only this text and the named recipient are covered"
                )
            },
        )
        Text(
            "No contact details, amounts or transaction list are added automatically. Review any details you choose to type."
        )
        if (active != null)
            Text("Opt-in recorded locally · not sent", style = MaterialTheme.typography.titleMedium)
        Button(
            enabled = !busy && summary.isNotBlank(),
            onClick = {
                val review =
                    LeadReview(
                        partner.merchantId,
                        partner.id,
                        partner.displayName,
                        partner.purpose,
                        summary,
                        partner.demo,
                    )
                onOptIn(summary, review.hash())
            },
        ) {
            Text(
                if (active == null) "Opt in to this summary (local preview)"
                else "Save reviewed opt-in"
            )
        }
        if (active != null)
            OutlinedButton(enabled = !busy, onClick = { onWithdraw(active.id) }) {
                Text("Withdraw opt-in")
            }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (message != null) Text(message)
    }
}
