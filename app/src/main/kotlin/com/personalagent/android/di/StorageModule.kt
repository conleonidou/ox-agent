package com.personalagent.android.di

import android.content.Context
import com.personalagent.android.AppSmsRuntime
import com.personalagent.android.BuildConfig
import com.personalagent.android.HabitWorkScheduler
import com.personalagent.android.explanationFacts
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.core.security.KeystoreSummaryCipher
import com.personalagent.data.campaigns.RoomEgressAuditLog
import com.personalagent.data.campaigns.RoomLeadConsentRepository
import com.personalagent.data.merchants.RoomMerchantRepository
import com.personalagent.data.observations.RoomObservationRepository
import com.personalagent.data.relationships.RoomAgentConversationRepository
import com.personalagent.data.relationships.RoomHabitRecomputation
import com.personalagent.data.relationships.RoomIntelligenceRepository
import com.personalagent.data.relationships.RoomMerchantEventRepository
import com.personalagent.data.relationships.RoomPurchaseSink
import com.personalagent.data.relationships.RoomRelationshipRepository
import com.personalagent.data.relationships.RoomSelfMessagingRepository
import com.personalagent.domain.agent.AgentConversation
import com.personalagent.domain.agent.AgentConversationRepository
import com.personalagent.domain.agent.AgentSms
import com.personalagent.domain.agent.AnswerPhraser
import com.personalagent.domain.agent.SelfMessagingRepository
import com.personalagent.domain.lifegraph.*
import com.personalagent.domain.privacy.*
import com.personalagent.domain.transactions.*
import com.personalagent.platform.genai.ModelBackends
import com.personalagent.platform.genai.ModelRouter
import com.personalagent.platform.notifications.NotificationRuntime
import com.personalagent.platform.sms.AndroidSmsSender
import com.personalagent.platform.sms.SmsGate
import com.personalagent.platform.sms.SmsRuntime
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.time.Clock
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object StorageModule {
    @Provides @Singleton fun cipher(): SummaryCipher = KeystoreSummaryCipher()

    @Provides
    @Singleton
    fun consents(
        db: PersonalAgentDatabase,
        cipher: SummaryCipher,
        clock: Clock,
    ): LeadConsentRepository = RoomLeadConsentRepository(db, cipher, clock)

    /** Release: no backend, so the router never asks the gate or contacts anything. */
    @Provides
    @Singleton
    fun modelRouter(db: PersonalAgentDatabase, clock: Clock): ModelRouter =
        ModelRouter(
            ModelBackends.model,
            AuditedPrivacyGate(ModelBackends.gate(clock), RoomEgressAuditLog(db, clock)),
        )

    /** Answers may be reworded by the local model only after the user asks a question. */
    @Provides
    fun phraser(models: ModelRouter): AnswerPhraser = AnswerPhraser { question, entry ->
        models.answer(question, entry.explanationFacts(), userInitiated = true)
    }

    @Provides
    @Singleton
    fun conversationStore(db: PersonalAgentDatabase, clock: Clock): AgentConversationRepository =
        RoomAgentConversationRepository(db, clock)

    @Provides
    @Singleton
    fun agent(
        messages: AgentConversationRepository,
        intelligence: IntelligenceRepository,
        clock: Clock,
        phraser: AnswerPhraser,
    ): AgentConversation =
        AgentConversation(messages, intelligence, clock, sample = false, phraser = phraser)

    @Provides
    @Singleton
    fun optIns(
        db: PersonalAgentDatabase,
        cipher: SummaryCipher,
        clock: Clock,
    ): SelfMessagingRepository = RoomSelfMessagingRepository(db, cipher, clock)

    /** Personal memory only; every text passes the audited Privacy Gate with the active opt-in. */
    @Provides
    @Singleton
    fun agentSms(
        @ApplicationContext context: Context,
        agent: AgentConversation,
        messages: AgentConversationRepository,
        optIns: SelfMessagingRepository,
        db: PersonalAgentDatabase,
        clock: Clock,
    ): AgentSms =
        AgentSms(
            agent,
            messages,
            optIns,
            AuditedPrivacyGate(SmsGate.gate(clock), RoomEgressAuditLog(db, clock)),
            AndroidSmsSender(context),
            clock,
        )

    @Provides fun smsRuntime(runtime: AppSmsRuntime): SmsRuntime = runtime

    @Provides
    @Singleton
    fun notificationRuntime(
        db: javax.inject.Provider<PersonalAgentDatabase>,
        clock: Clock,
        scheduler: HabitWorkScheduler,
    ): NotificationRuntime =
        object : NotificationRuntime {
            override val allowedPackages =
                if (BuildConfig.DEBUG)
                    setOf(
                        "com.example.bank.alpha",
                        "com.example.bank.beta",
                        "com.example.bank.gamma",
                    )
                else emptySet()
            private val ingestion by lazy {
                NotificationIngestion(
                    allowedPackages,
                    DeterministicTransactionParser(),
                    RoomPurchaseSink(db.get(), clock, scheduler::merchant),
                )
            }

            override suspend fun ingest(envelope: NotificationEnvelope) {
                ingestion.ingest(envelope)
            }
        }

    @Provides
    @Singleton
    fun database(@ApplicationContext context: Context): PersonalAgentDatabase =
        PersonalAgentDatabase.open(context)

    @Provides
    @Singleton
    fun observations(
        db: PersonalAgentDatabase,
        clock: Clock,
        scheduler: HabitWorkScheduler,
    ): ObservationRepository = RoomObservationRepository(db, clock, scheduler::pending)

    @Provides
    @Singleton
    fun merchants(db: PersonalAgentDatabase): MerchantRepository = RoomMerchantRepository(db)

    @Provides
    @Singleton
    fun events(
        db: PersonalAgentDatabase,
        clock: Clock,
        scheduler: HabitWorkScheduler,
    ): MerchantEventRepository = RoomMerchantEventRepository(db, clock, scheduler::merchant)

    @Provides
    @Singleton
    fun habits(db: PersonalAgentDatabase, clock: Clock): HabitRecomputation =
        RoomHabitRecomputation(db, clock)

    @Provides
    @Singleton
    fun intelligence(db: PersonalAgentDatabase): IntelligenceRepository =
        RoomIntelligenceRepository(db)

    @Provides
    @Singleton
    fun relationships(db: PersonalAgentDatabase): RelationshipRepository =
        RoomRelationshipRepository(db)
}
