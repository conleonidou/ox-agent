package com.personalagent.android

import android.content.Context
import androidx.work.*
import com.personalagent.domain.agent.AgentSms
import com.personalagent.platform.sms.SmsRuntime
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException

/** Answers a text from the user's own number; AgentSms ignores every other sender. */
class SmsInboundWorker(context: Context, params: WorkerParameters, private val sms: AgentSms) :
    CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val from = inputData.getString(FROM) ?: return Result.failure()
        val body = inputData.getString(BODY) ?: return Result.failure()
        return try {
            sms.onInbound(from, body)
            Result.success()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Result.failure()
        }
    }

    companion object {
        const val FROM = "from"
        const val BODY = "body"
    }
}

/** Moves received texts off the broadcast thread; the body is bounded by the SMS itself. */
@Singleton
class AppSmsRuntime @Inject constructor(@ApplicationContext private val context: Context) :
    SmsRuntime {
    override fun received(from: String, body: String) {
        WorkManager.getInstance(context)
            .enqueue(
                OneTimeWorkRequestBuilder<SmsInboundWorker>()
                    .setInputData(
                        workDataOf(
                            SmsInboundWorker.FROM to from,
                            SmsInboundWorker.BODY to body.take(2000),
                        )
                    )
                    .build()
            )
    }
}
