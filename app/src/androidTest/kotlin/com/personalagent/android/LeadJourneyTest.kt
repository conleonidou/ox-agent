package com.personalagent.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.personalagent.core.security.KeystoreSummaryCipher
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class LeadJourneyTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun scroll(text: String) {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(text))
    }

    private fun await(text: String) {
        compose.waitUntil(15000) {
            compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun reviewedOptInCanBeWithdrawnAndNeverClaimsDelivery() {
        compose.onNodeWithText("Continue").performClick()
        compose.onNodeWithText("Continue without access").performScrollTo().performClick()
        await("No relationships yet")
        scroll("Explore Coffee Lab sample")
        compose.onNodeWithText("Explore Coffee Lab sample").performClick()
        await("Coffee Lab sample")
        compose.waitUntil(15000) {
            compose.onAllNodesWithText("Loading local memory…").fetchSemanticsNodes().isEmpty()
        }
        scroll("Review lead for Coffee Lab")
        compose.onNodeWithText("Review lead for Coffee Lab").performClick()
        await("Review your lead")
        scroll("Summary to review")
        compose
            .onNode(hasSetTextAction())
            .performTextReplacement("I would like relevant coffee offers.")
        compose.activityRule.scenario.onActivity { activity ->
            (activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
                    as android.view.inputmethod.InputMethodManager)
                .hideSoftInputFromWindow(activity.window.decorView.windowToken, 0)
        }
        scroll("Opt in to this summary (local preview)")
        compose.onNodeWithText("Opt in to this summary (local preview)").performClick()
        await("Opt-in recorded locally · not sent")
        scroll("Withdraw opt-in")
        compose.onNodeWithText("Withdraw opt-in").performClick()
        await("Opt in to this summary (local preview)")
        compose.onAllNodesWithText("Opt-in recorded locally · not sent").assertCountEquals(0)
    }

    @Test
    fun keystoreEncryptionAuthenticatesPayloadAndBinding() {
        val cipher = KeystoreSummaryCipher()
        val bytes = cipher.encrypt("Reviewed summary", "recipient-and-payload")
        assertEquals("Reviewed summary", cipher.decrypt(bytes, "recipient-and-payload"))
        assertFalse(
            bytes.contentEquals(cipher.encrypt("Reviewed summary", "recipient-and-payload"))
        )
        try {
            cipher.decrypt(bytes, "different-recipient")
            fail("Wrong binding accepted")
        } catch (_: java.security.GeneralSecurityException) {}
        bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
        try {
            cipher.decrypt(bytes, "recipient-and-payload")
            fail("Tampered data accepted")
        } catch (_: java.security.GeneralSecurityException) {}
    }
}
