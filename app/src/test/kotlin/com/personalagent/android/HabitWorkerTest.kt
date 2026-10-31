package com.personalagent.android

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.*
import androidx.work.testing.TestListenableWorkerBuilder
import com.personalagent.core.model.NegativeEvent
import com.personalagent.domain.agent.*
import com.personalagent.domain.lifegraph.HabitRecomputation
import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.domain.lifegraph.IntelligenceRepository
import java.time.Clock
import javax.inject.Provider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35])
class HabitWorkerTest {
    private class Fake : HabitRecomputation {
        var call = ""
        var failure: Exception? = null

        private fun record(value: String) {
            failure?.let { throw it }
            call = value
        }

        override suspend fun recompute(merchantId: String) = record(merchantId)

        override suspend fun recomputeAll() = record("all")

        override suspend fun recomputePending() = record("pending")

        override fun negativeEvents() = flowOf(emptyList<NegativeEvent>())
    }

    /** Counts agent refreshes by counting reads of the intelligence snapshot. */
    private class Agent {
        var refreshes = 0
        val conversation =
            AgentConversation(
                object : AgentConversationRepository {
                    override fun observe() = MutableStateFlow(emptyList<AgentMessage>())

                    override suspend fun append(drafts: List<AgentMessageDraft>) = Unit

                    override suspend fun unnotified(
                        kinds: Set<AgentMessageKind>,
                        since: java.time.Instant,
                    ) = emptyList<AgentMessage>()

                    override suspend fun markNotified(id: String) = Unit

                    override suspend fun recent(limit: Int) = emptyList<AgentMessage>()
                },
                object : IntelligenceRepository {
                    override fun observe() = flow {
                        refreshes++
                        emit(emptyList<IntelligenceEntry>())
                    }
                },
                Clock.systemUTC(),
                sample = false,
            )

        /** Off: posting is a no-op that still runs the real AgentNotifications path. */
        val notifications =
            AgentNotifications(
                conversation,
                object : AgentConversationRepository {
                    override fun observe() = MutableStateFlow(emptyList<AgentMessage>())

                    override suspend fun append(drafts: List<AgentMessageDraft>) = Unit

                    override suspend fun unnotified(
                        kinds: Set<AgentMessageKind>,
                        since: java.time.Instant,
                    ) = emptyList<AgentMessage>()

                    override suspend fun markNotified(id: String) = Unit

                    override suspend fun recent(limit: Int) = emptyList<AgentMessage>()
                },
                { null },
                { _, _ -> error("nothing to show") },
                Clock.systemUTC(),
            )
    }

    private fun worker(
        fake: Fake,
        data: Data = Data.EMPTY,
        agent: Agent = Agent(),
    ): HabitRecomputeWorker {
        val context = ApplicationProvider.getApplicationContext<Context>()
        return TestListenableWorkerBuilder<HabitRecomputeWorker>(context)
            .setWorkerFactory(
                HabitWorkerFactory(
                    Provider { fake },
                    Provider { agent.conversation },
                    Provider { agent.notifications },
                    Provider { error("sample unused") },
                )
            )
            .setInputData(data)
            .build()
    }

    @Test
    fun routesPeriodicMerchantAndPendingWork() = runTest {
        val fake = Fake()
        assertEquals(ListenableWorker.Result.success(), worker(fake).doWork())
        assertEquals("all", fake.call)
        worker(fake, workDataOf("merchantId" to "coffee")).doWork()
        assertEquals("coffee", fake.call)
        worker(fake, workDataOf("pendingOnly" to true)).doWork()
        assertEquals("pending", fake.call)
    }

    @Test
    fun agentRefreshesOnlyAfterSuccessfulRecomputation() = runTest {
        val fake = Fake()
        val agent = Agent()
        worker(fake, agent = agent).doWork()
        assertEquals(1, agent.refreshes)
        fake.failure = IllegalStateException("storage unavailable")
        assertEquals(ListenableWorker.Result.retry(), worker(fake, agent = agent).doWork())
        assertEquals(1, agent.refreshes)
    }

    @Test
    fun failuresRetryAndCancellationPropagates() = runTest {
        val fake = Fake()
        fake.failure = IllegalStateException("storage unavailable")
        assertEquals(ListenableWorker.Result.retry(), worker(fake).doWork())
        fake.failure = CancellationException("cancelled")
        try {
            worker(fake).doWork()
            fail("Cancellation must propagate")
        } catch (_: CancellationException) {}
    }

    @Test
    fun dailyWorkRequiresBatteryNotLow() {
        val spec = HabitWorkScheduler.periodicRequest().workSpec
        assertEquals(24L * 60 * 60 * 1000, spec.intervalDuration)
        assertTrue(spec.constraints.requiresBatteryNotLow())
        assertEquals(NetworkType.NOT_REQUIRED, spec.constraints.requiredNetworkType)
    }
}
