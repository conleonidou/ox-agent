package com.personalagent.domain.agent

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import com.personalagent.core.model.SignalSource
import com.personalagent.domain.lifegraph.IntelligenceRepository
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AgentNotificationsTest {
    private val clock = Clock.fixed(NOW, ZoneOffset.UTC)
    private val entries =
        listOf(
            entry(
                "b",
                "Coffee Lab",
                RelationshipState.LAPSED,
                NegativeEventSeverity.HIGH,
                source = SignalSource.TRANSACTION_NOTIFICATION,
            )
        )

    private class Shade(var fail: Boolean = false) : MessagePoster {
        val shown = mutableListOf<Pair<List<String>, String>>()

        override suspend fun post(thread: List<AgentMessage>, newest: AgentMessage) {
            if (fail) error("notifications blocked")
            shown += thread.map { it.text } to newest.text
        }
    }

    private fun agent(store: Store) =
        AgentConversation(
            store,
            object : IntelligenceRepository {
                override fun observe() = flowOf(entries)
            },
            clock,
            sample = false,
        )

    private fun notifications(store: Store, shade: Shade, since: Instant? = NOW.minusSeconds(60)) =
        AgentNotifications(agent(store), store, { since }, shade, clock)

    @Test
    fun proactiveMessagesAreShownOnceEachAfterOptIn() = runBlocking {
        val store = Store()
        agent(store).refresh()
        val shade = Shade()
        val n = notifications(store, shade)
        assertEquals(3, n.postPending())
        assertEquals(0, n.postPending())
        assertEquals(
            listOf(
                "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.",
                "Your weekly summary: 1 routine I'm following.",
                "Coffee Lab: lapsed, 0 purchases in the last 30 days.",
            ),
            shade.shown.map { it.second },
        )
        // Each notification renders the recent thread ending with the announced message.
        assertTrue(shade.shown.all { (thread, newest) -> newest in thread })
    }

    @Test
    fun nothingIsShownWhileOffOrForHistoryBeforeTheOptIn() = runBlocking {
        val store = Store()
        agent(store).refresh()
        val shade = Shade()
        assertEquals(0, notifications(store, shade, since = null).postPending())
        notifications(store, shade, since = null).welcome()
        notifications(store, shade, since = null).onReply("Coffee Lab?")
        assertEquals(0, notifications(store, shade, since = NOW.plusSeconds(1)).postPending())
        assertTrue(shade.shown.isEmpty())
        assertEquals(3, store.flow.value.size)
    }

    @Test
    fun failuresRetryLater() = runBlocking {
        val store = Store()
        agent(store).refresh()
        val shade = Shade(fail = true)
        assertEquals(0, notifications(store, shade).postPending())
        assertTrue(store.notified.isEmpty())
        shade.fail = false
        assertEquals(3, notifications(store, shade).postPending())
    }

    @Test
    fun welcomeThenRepliesAreAnsweredInTheShade() = runBlocking {
        val store = Store()
        val shade = Shade()
        val n = notifications(store, shade)
        n.welcome()
        assertTrue(shade.shown.first().second.startsWith("I'll message you here"))
        n.welcome() // idempotent per opt-in
        assertEquals(1, store.flow.value.count { it.kind == AgentMessageKind.NOTE })
        n.onReply("  How am I doing with Coffee Lab? ")
        assertEquals(
            "Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. " +
                "Last purchase 35 days ago.",
            shade.shown.last().second,
        )
        assertTrue("How am I doing with Coffee Lab?" in shade.shown.last().first)
        n.onReply("   ")
        assertEquals(
            listOf(AgentRole.AGENT, AgentRole.USER, AgentRole.AGENT),
            store.flow.value
                .filter { it.kind != AgentMessageKind.NUDGE && it.kind != AgentMessageKind.DIGEST }
                .map { it.role },
        )
    }
}
