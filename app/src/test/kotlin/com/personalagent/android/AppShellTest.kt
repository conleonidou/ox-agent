package com.personalagent.android

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AppShellTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun userCanExploreWithoutGrantingPermissions() {
        compose.onNodeWithText("Your memory, on your device").assertIsDisplayed()
        compose.onNodeWithText("Continue").performClick()
        compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        compose.onNodeWithText("What My Agent Knows").assertIsDisplayed()
        compose.onNodeWithText("Privacy Center").performClick()
        compose.onNodeWithText("Back to timeline").performClick()
        compose.onNodeWithText("What My Agent Knows").assertIsDisplayed()
        compose.onNodeWithText("Data sources").performClick()
        compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        compose.onNodeWithText("What My Agent Knows").assertIsDisplayed()
    }

    @Test
    fun missingRelationshipHasAnExplicitRecoveryPath() {
        compose.runOnIdle { compose.activity.navigation.navigate("relationship/missing") }
        compose.waitUntil(10000) {
            compose
                .onAllNodesWithText("Relationship unavailable")
                .fetchSemanticsNodes()
                .isNotEmpty()
        }
        compose.onNodeWithText("Relationship unavailable").assertIsDisplayed()
        compose.onNodeWithText("Back to timeline").performClick()
        compose.onNodeWithText("Your memory, on your device").assertIsDisplayed()
    }

    @Test
    fun returningFromPermissionsDoesNotDuplicateTimelineOnBackStack() {
        compose.onNodeWithText("Continue").performClick()
        compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        repeat(2) {
            compose.onNodeWithText("Data sources").performClick()
            compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        }
        compose.runOnIdle { assertNull(compose.activity.navigation.previousBackStackEntry) }
    }
}
