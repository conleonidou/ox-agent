package com.personalagent.android

import android.content.Context
import androidx.work.*
import com.personalagent.domain.agent.AgentConversation
import com.personalagent.domain.agent.AgentNotifications
import com.personalagent.domain.lifegraph.HabitRecomputation
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException

class HabitRecomputeWorker(
    context: Context,
    params: WorkerParameters,
    private val habits: HabitRecomputation,
    private val agent: AgentConversation? = null,
    private val notifications: AgentNotifications? = null,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result =
        try {
            val merchantId = inputData.getString("merchantId")
            when {
                merchantId != null -> habits.recompute(merchantId)
                inputData.getBoolean("pendingOnly", false) -> habits.recomputePending()
                else -> habits.recomputeAll()
            }
            // Fresh relationships may make a nudge or digest due; deterministic and idempotent.
            agent?.refresh()
            // Shows new nudges/digest lines if the user turned agent notifications on.
            notifications?.postPending()
            Result.success()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Result.retry()
        }
}

/** Answers a reply typed into an agent notification (sample replies go to the sample). */
class AgentReplyWorker(
    context: Context,
    params: WorkerParameters,
    private val personal: AgentNotifications,
    private val sample: () -> AgentNotifications?,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val text = inputData.getString(TEXT) ?: return Result.failure()
        val target = if (inputData.getBoolean(SAMPLE, false)) sample() else personal
        return try {
            target?.onReply(text)
            Result.success()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Result.failure()
        }
    }

    companion object {
        const val TEXT = "text"
        const val SAMPLE = "sample"
    }
}

class HabitWorkerFactory
@Inject
constructor(
    private val habits: Provider<HabitRecomputation>,
    private val agent: Provider<AgentConversation>,
    private val notifications: Provider<AgentNotifications>,
    private val demo: Provider<DemoController>,
) : WorkerFactory() {
    override fun createWorker(
        appContext: Context,
        workerClassName: String,
        workerParameters: WorkerParameters,
    ): ListenableWorker? =
        when (workerClassName) {
            HabitRecomputeWorker::class.java.name ->
                HabitRecomputeWorker(
                    appContext,
                    workerParameters,
                    habits.get(),
                    agent.get(),
                    notifications.get(),
                )
            AgentReplyWorker::class.java.name ->
                AgentReplyWorker(appContext, workerParameters, notifications.get()) {
                    demo.get().notifications
                }
            else -> null
        }
}

@Singleton
class HabitWorkScheduler @Inject constructor(@ApplicationContext private val context: Context) {
    fun periodic() {
        WorkManager.getInstance(context)
            .enqueueUniquePeriodicWork(
                "habit-daily",
                ExistingPeriodicWorkPolicy.KEEP,
                periodicRequest(),
            )
        pending()
    }

    fun merchant(id: String) = enqueue("habit-merchant:$id", workDataOf("merchantId" to id))

    fun pending() = enqueue("habit-pending", workDataOf("pendingOnly" to true))

    private fun enqueue(name: String, data: Data) {
        WorkManager.getInstance(context)
            .enqueueUniqueWork(
                name,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                OneTimeWorkRequestBuilder<HabitRecomputeWorker>().setInputData(data).build(),
            )
    }

    companion object {
        fun periodicRequest() =
            PeriodicWorkRequestBuilder<HabitRecomputeWorker>(24, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiresBatteryNotLow(true).build())
                .build()
    }
}
