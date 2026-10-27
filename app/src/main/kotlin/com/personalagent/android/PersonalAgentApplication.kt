package com.personalagent.android

import android.app.Application
import androidx.work.Configuration
import com.personalagent.platform.notifications.NotificationRuntime
import com.personalagent.platform.notifications.NotificationRuntimeOwner
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject

@HiltAndroidApp
class PersonalAgentApplication : Application(), Configuration.Provider, NotificationRuntimeOwner {
    @Inject override lateinit var notificationRuntime: NotificationRuntime
    @Inject lateinit var workerFactory: HabitWorkerFactory
    @Inject lateinit var scheduler: HabitWorkScheduler
    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder().setWorkerFactory(workerFactory).build()

    override fun onCreate() {
        super.onCreate()
        scheduler.periodic()
    }
}
