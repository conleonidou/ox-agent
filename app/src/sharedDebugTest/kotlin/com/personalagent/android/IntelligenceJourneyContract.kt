package com.personalagent.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

abstract class IntelligenceJourneyContract {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun scrollTo(text: String) {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(text))
    }

    private fun awaitText(text: String) {
        compose.waitUntil(15000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun coffeeLabFixtureReachesExplainableUiWithoutDuplicates() {
        compose.onNodeWithText("Continue").performClick()
        compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        awaitText("No relationships yet")
        scrollTo("Explore Coffee Lab sample")
        compose.onNodeWithText("Explore Coffee Lab sample").performClick()
        awaitText("Coffee Lab sample")
        compose.waitUntil(15000) {
            compose.onAllNodesWithText("Loading local memory…").fetchSemanticsNodes().isEmpty()
        }
        scrollTo("Coffee Lab")
        compose.onNodeWithText("Coffee Lab").assertIsDisplayed().performClick()
        compose.onNodeWithText("Regular customer · Lapsed").assertIsDisplayed()
        scrollTo("Gap at evaluation: 35 days")
        compose.onNodeWithText("Gap at evaluation: 35 days").assertIsDisplayed()
        scrollTo("Usual interval: 7 days")
        compose.onNodeWithText("Usual interval: 7 days").assertIsDisplayed()
        scrollTo("8 local records · newest first. Each purchase below links to its source.")
        compose
            .onNodeWithText(
                "8 local records · newest first. Each purchase below links to its source."
            )
            .assertIsDisplayed()
        scrollTo("Observation: sample:coffee-lab-weekly-v1:txn-008")
        compose
            .onNodeWithText("Observation: sample:coffee-lab-weekly-v1:txn-008")
            .assertIsDisplayed()
        scrollTo("Back to timeline")
        compose.onNodeWithText("Back to timeline").performClick()
        scrollTo("Back to my memory")
        compose.onNodeWithText("Back to my memory").performClick()
        awaitText("No relationships yet")
        scrollTo("Explore Coffee Lab sample")
        compose.onNodeWithText("Explore Coffee Lab sample").performClick()
        compose.waitUntil(15000) {
            compose.onAllNodesWithText("Loading local memory…").fetchSemanticsNodes().isEmpty()
        }
        scrollTo("8 purchases in the last 90 days")
        compose.onNodeWithText("8 purchases in the last 90 days").assertIsDisplayed()
        runBlocking {
            val entry =
                DemoController(ApplicationProvider.getApplicationContext())
                    .repository
                    .observe()
                    .first()
                    .single()
            assertEquals(8, entry.events.size)
            assertEquals(8, entry.observations.size)
            assertEquals(0.98, entry.observations.first().candidate.confidence, 0.0)
            assertEquals(0.8, entry.relationship.confidence, 0.00001)
            assertEquals(35 * 24.0, entry.negativeEvent!!.gapHours, 0.0)
            assertEquals(
                entry.relationship.observationIds,
                entry.observations.map { it.candidate.id }.toSet(),
            )
        }
    }
}
