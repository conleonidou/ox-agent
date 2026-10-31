package com.personalagent.android

import android.net.Uri
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import com.personalagent.core.ui.AgentTheme
import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.feature.conversation.ConversationScreen
import com.personalagent.feature.leads.LeadReviewScreen
import com.personalagent.feature.onboarding.OnboardingScreen
import com.personalagent.feature.permissions.PermissionsScreen
import com.personalagent.feature.privacycenter.PrivacyCenterScreen
import com.personalagent.feature.relationshipdetail.RelationshipDetailScreen
import com.personalagent.feature.timeline.TimelineScreen

@Composable
fun PersonalAgentApp(
    nav: NavHostController,
    state: IntelligenceUiState,
    sampleAvailable: Boolean,
    onLoadSample: () -> Unit,
    onShowPersonal: () -> Unit,
    onRetry: () -> Unit,
    notificationAccess: Boolean,
    onOpenAccessSettings: () -> Unit,
    onOptIn: (String, String, String) -> Unit,
    onWithdraw: (String) -> Unit,
    onRequestSummary: (IntelligenceEntry) -> Unit = {},
    onOpenAgent: () -> Unit = {},
    onAsk: (String) -> Unit = {},
    onEnableNotifications: () -> Unit = {},
    onDisableNotifications: () -> Unit = {},
) {
    AgentTheme {
        Scaffold { padding ->
            NavHost(nav, startDestination = "onboarding", modifier = Modifier.padding(padding)) {
                composable("onboarding") {
                    OnboardingScreen(onContinue = { nav.navigate("permissions") })
                }
                composable("permissions") {
                    PermissionsScreen(
                        accessGranted = notificationAccess,
                        onOpenSettings = onOpenAccessSettings,
                        onContinue = {
                            nav.navigate("timeline") {
                                popUpTo(nav.graph.id)
                                launchSingleTop = true
                            }
                        },
                    )
                }
                composable("timeline") {
                    TimelineScreen(
                        leadMerchantIds =
                            state.entries
                                .filter { leadMatch(it, state.sample) != null }
                                .map { it.merchant.id }
                                .toSet(),
                        onReviewLead = { nav.navigate("lead/${Uri.encode(it)}") },
                        entries = state.entries,
                        loading = state.loading,
                        error = state.error,
                        sample = state.sample,
                        sampleAvailable = sampleAvailable,
                        onLoadSample = onLoadSample,
                        onShowPersonal = onShowPersonal,
                        onRetry = onRetry,
                        onOpenMerchant = { nav.navigate("relationship/${Uri.encode(it)}") },
                        onOpenPermissions = { nav.navigate("permissions") },
                        onOpenPrivacy = { nav.navigate("privacy") },
                        onOpenMessages = { nav.navigate("messages") },
                    )
                }
                composable("messages") {
                    LaunchedEffect(state.sample, state.loading) { onOpenAgent() }
                    ConversationScreen(
                        messages = state.messages,
                        sample = state.sample,
                        busy = state.agentBusy,
                        onSend = onAsk,
                        onBack = { nav.popBackStack() },
                    )
                }
                composable("relationship/{merchantId}") { entry ->
                    val found =
                        state.entries.find {
                            it.merchant.id == entry.arguments?.getString("merchantId")
                        }
                    LaunchedEffect(found?.let(::summaryKey)) { found?.let(onRequestSummary) }
                    RelationshipDetailScreen(
                        entry = found,
                        modelSummary = found?.let { state.modelSummaries[summaryKey(it)] },
                        loading = state.loading,
                        error = state.error,
                        sample = state.sample,
                        onRetry = onRetry,
                        onBack = { nav.popBackStack() },
                    )
                }
                composable("lead/{merchantId}") { route ->
                    val id = route.arguments?.getString("merchantId").orEmpty()
                    LeadReviewScreen(
                        match =
                            state.entries
                                .find { it.merchant.id == id }
                                ?.let { leadMatch(it, state.sample) },
                        consents = state.consents,
                        busy = state.consentBusy,
                        message = state.consentMessage,
                        onOptIn = { summary, hash -> onOptIn(id, summary, hash) },
                        onWithdraw = onWithdraw,
                        onBack = { nav.popBackStack() },
                    )
                }
                composable("privacy") {
                    PrivacyCenterScreen(
                        onBack = { nav.popBackStack() },
                        notificationsOn = state.notificationsOn,
                        notificationsMessage = state.notificationsMessage,
                        onEnableNotifications = onEnableNotifications,
                        onDisableNotifications = onDisableNotifications,
                    )
                }
            }
        }
    }
}
