package com.personalagent.android

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.*
import androidx.work.testing.TestListenableWorkerBuilder
import com.personalagent.core.model.NegativeEvent
import com.personalagent.domain.lifegraph.HabitRecomputation
import javax.inject.Provider
import kotlinx.coroutines.CancellationException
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

    private fun worker(fake: Fake, data: Data = Data.EMPTY): HabitRecomputeWorker {
        val context = ApplicationProvider.getApplicationContext<Context>()
        return TestListenableWorkerBuilder<HabitRecomputeWorker>(context)
            .setWorkerFactory(HabitWorkerFactory(Provider { fake }))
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
