package com.personalagent.platform.sms

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import android.telephony.SmsManager
import com.personalagent.domain.agent.SmsSender
import com.personalagent.domain.privacy.DeterministicPrivacyGate
import com.personalagent.domain.privacy.EgressProtocol
import com.personalagent.domain.privacy.PrivacyGate
import java.time.Clock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Hands received texts to the app, which queues them off the broadcast thread. */
interface SmsRuntime {
    fun received(from: String, body: String)
}

interface SmsRuntimeOwner {
    val smsRuntime: SmsRuntime
}

object SmsPermissions {
    val REQUIRED = arrayOf(Manifest.permission.SEND_SMS, Manifest.permission.RECEIVE_SMS)

    fun supported(context: Context): Boolean =
        context.packageManager.hasSystemFeature(
            if (Build.VERSION.SDK_INT >= 33) PackageManager.FEATURE_TELEPHONY_MESSAGING
            else PackageManager.FEATURE_TELEPHONY
        )

    fun granted(context: Context): Boolean =
        REQUIRED.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
}

/** The only place that enables SELF_SMS_V1 (enforced by checkArchitecture). */
object SmsGate {
    fun gate(clock: Clock): PrivacyGate =
        DeterministicPrivacyGate(clock, setOf(EgressProtocol.SELF_SMS_V1))
}

/** Sends through the platform SMS manager; multipart for long messages. Nothing is logged. */
class AndroidSmsSender(private val context: Context) : SmsSender {
    override suspend fun send(to: String, text: String) =
        withContext(Dispatchers.IO) {
            check(SmsPermissions.granted(context)) { "SMS permission not granted" }
            val manager = context.getSystemService(SmsManager::class.java)
            val parts = manager.divideMessage(text)
            manager.sendMultipartTextMessage(to, null, parts, null, null)
        }
}

/**
 * Receives SMS_RECEIVED from the system only (guarded by BROADCAST_SMS). Parts are joined per
 * sender; the app decides whether the sender is the opted-in number.
 */
class AgentSmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val owner = context.applicationContext as? SmsRuntimeOwner ?: return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        messages
            .filterNotNull()
            .groupBy { it.originatingAddress.orEmpty() }
            .forEach { (from, parts) ->
                val body = parts.joinToString("") { it.messageBody.orEmpty() }
                if (from.isNotBlank() && body.isNotBlank()) owner.smsRuntime.received(from, body)
            }
    }
}
