package com.personalagent.android

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DependencyInjectionTest {
    @Test
    fun applicationComponentInjectsActivityClock() {
        Robolectric.buildActivity(MainActivity::class.java).use { controller ->
            val activity = controller.setup().get()
            assertEquals(ZoneOffset.UTC, activity.clock.zone)
            assertNotNull(activity.clock.instant())
        }
    }

    @Test
    fun onlyDebugBuildsMayUseInternetAndNeverBackup() {
        val app = ApplicationProvider.getApplicationContext<PersonalAgentApplication>()
        @Suppress("DEPRECATION")
        val info =
            app.packageManager.getPackageInfo(app.packageName, PackageManager.GET_PERMISSIONS)
        // PR-013: debug builds reach the developer's loopback model; release builds never network.
        assertEquals(
            BuildConfig.DEBUG,
            info.requestedPermissions.orEmpty().contains("android.permission.INTERNET"),
        )
        assertEquals(0, app.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
    }

    @Test
    fun smsIsTwoWayWithOwnNumberOnlyAndReceiverIsSystemOnly() {
        val app = ApplicationProvider.getApplicationContext<PersonalAgentApplication>()
        @Suppress("DEPRECATION")
        val info =
            app.packageManager.getPackageInfo(
                app.packageName,
                PackageManager.GET_PERMISSIONS or PackageManager.GET_RECEIVERS,
            )
        val sms = info.requestedPermissions.orEmpty().filter { "SMS" in it }.toSet()
        // PR-015: exactly send + receive; never read the SMS inbox.
        assertEquals(setOf("android.permission.SEND_SMS", "android.permission.RECEIVE_SMS"), sms)
        val receiver =
            info.receivers.orEmpty().single {
                it.name == "com.personalagent.platform.sms.AgentSmsReceiver"
            }
        assertEquals("android.permission.BROADCAST_SMS", receiver.permission)
    }
}
