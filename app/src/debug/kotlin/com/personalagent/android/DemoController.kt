package com.personalagent.android

import android.content.Context
import com.personalagent.benchmark.SyntheticFixtures
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.core.model.*
import com.personalagent.core.security.KeystoreSummaryCipher
import com.personalagent.data.campaigns.RoomLeadConsentRepository
import com.personalagent.data.merchants.RoomMerchantRepository
import com.personalagent.data.observations.RoomObservationRepository
import com.personalagent.data.relationships.*
import com.personalagent.domain.agent.AgentConversation
import com.personalagent.domain.agent.AgentNotifications
import com.personalagent.domain.agent.AnswerPhraser
import com.personalagent.domain.merchantresolver.*
import com.personalagent.domain.transactions.*
import dagger.hilt.android.qualifiers.ApplicationContext
import java.time.Clock
import java.time.ZoneOffset
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** Explicit, separate sample store: never imports into or deletes personal memory. */
@Singleton
class DemoController
@Inject
constructor(
    @ApplicationContext private val context: Context,
    // Hilt injects the model-backed phraser; tests constructing the sample directly get none.
    private val phraser: AnswerPhraser = AnswerPhraser { _, _ -> null },
    private val prefs: AgentNotificationPrefs? = null,
) {
    val available = true
    private val db by lazy { PersonalAgentDatabase.open(context, "coffee-lab-sample.db") }
    val consents by lazy {
        RoomLeadConsentRepository(db, KeystoreSummaryCipher(), Clock.systemUTC())
    }
    val repository by lazy { RoomIntelligenceRepository(db) }
    /** The sample conversation runs at the fixture's fixed evaluation time, in the sample store. */
    private val sampleClock by lazy {
        Clock.fixed(SyntheticFixtures.bundled("coffee-lab-weekly").endAt, ZoneOffset.UTC)
    }
    private val messages by lazy { RoomAgentConversationRepository(db, sampleClock) }
    val conversation by lazy {
        AgentConversation(messages, repository, sampleClock, sample = true, phraser = phraser)
    }
    /** Debug only: the fictional sample can notify on its own, clearly labelled channel. */
    val notifications: AgentNotifications? by lazy {
        prefs?.let {
            AgentNotifications(
                conversation,
                messages,
                it.sample,
                AgentNotificationPoster(context, sample = true),
                sampleClock,
            )
        }
    }
    private val lock = Mutex()

    suspend fun load() =
        withContext(Dispatchers.IO) {
            lock.withLock {
                val fixture = SyntheticFixtures.bundled("coffee-lab-weekly")
                val clock = Clock.fixed(fixture.endAt, ZoneOffset.UTC)
                val merchants = RoomMerchantRepository(db)
                val catalog = FictionalMerchantCatalog.load()
                val coffee = catalog.merchants.single { it.displayName == "Coffee Lab" }
                if (merchants.find(coffee.id) == null) merchants.save(coffee)
                catalog.aliases
                    .filter { it.merchantId == coffee.id }
                    .forEach { merchants.addAlias(it) }
                val observations = RoomObservationRepository(db, clock)
                val events = RoomMerchantEventRepository(db, clock)
                val existing = events.history(coffee.id, fixture.startAt).map { it.id }.toSet()
                val resolver = DeterministicMerchantResolver(merchants)
                val parser = DeterministicTransactionParser()
                for (row in fixture.transactions) {
                    val parsed =
                        parser.parse(
                            NotificationEnvelope(
                                row.sourcePackage,
                                row.occurredAt,
                                row.title,
                                row.text,
                                null,
                                null,
                            )
                        )
                    check(parsed is ParseResult.Success) { "Sample purchase could not be parsed" }
                    val value = parsed.value
                    val descriptor = requireNotNull(value.merchantDescriptor)
                    val resolution =
                        resolver.resolve(descriptor, ResolutionContext(category = "CAFE"))
                    check(resolution.status == ResolutionStatus.RESOLVED) {
                        "Sample merchant needs review"
                    }
                    val merchant = requireNotNull(resolution.merchant)
                    val observationId = "sample:${fixture.id}:${row.id}"
                    observations.ingest(
                        ObservationCandidate(
                            observationId,
                            SignalSource.SYNTHETIC,
                            value.occurredAt,
                            value.sourcePackage,
                            mapOf(
                                "type" to "TRANSACTION",
                                "merchant_descriptor" to descriptor,
                                "amount_minor" to requireNotNull(value.amountMinor).toString(),
                                "currency" to requireNotNull(value.currency),
                            ),
                            value.confidence,
                        )
                    )
                    val eventId = "event:$observationId"
                    if (eventId !in existing)
                        events.record(
                            MerchantEvent(
                                eventId,
                                merchant.id,
                                value.occurredAt,
                                EventType.PURCHASE_AT_MERCHANT,
                                value.amountMinor,
                                value.currency,
                                minOf(value.confidence, resolution.confidence),
                                setOf(observationId),
                            )
                        )
                }
                RoomHabitRecomputation(db, clock).recomputeAll()
            }
        }
}
