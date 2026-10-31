package com.personalagent.data.relationships

import android.database.Cursor
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.core.testing.GoldenFixtures
import com.personalagent.data.merchants.RoomMerchantRepository
import com.personalagent.data.observations.RoomObservationRepository
import com.personalagent.domain.agent.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Golden fixture for the TypeScript storage layer (mobile/src/data). A scripted operation log runs
 * against the Room database; after every operation the fixture records whether it failed, what it
 * returned and the full contents of every table, so the port must reproduce writes, cascades,
 * rollbacks and query ordering exactly. The schema is taken from the live database.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class StorageGoldenExport {
    private val t0 = Instant.parse("2026-10-16T09:00:00.123Z").toEpochMilli()
    private val hour = 3_600_000L
    private val day = 86_400_000L

    private fun op(name: String, vararg fields: Pair<String, Any?>): Map<String, Any?> =
        linkedMapOf<String, Any?>("op" to name).apply { putAll(fields) }

    private fun merchant(id: String, name: String, category: String?) =
        op(
            "saveMerchant",
            "id" to id,
            "displayName" to name,
            "normalizedName" to name.uppercase(),
            "category" to category,
            "resolutionConfidence" to 0.95,
        )

    private fun ingest(id: String, at: Long, now: Long, amount: String = "420") =
        op(
            "ingest",
            "id" to id,
            "source" to "SYNTHETIC",
            "occurredAt" to at,
            "sourcePackage" to "com.example.bank",
            "normalized" to
                linkedMapOf(
                    "merchant" to "Coffee Lab",
                    "currency" to "EUR",
                    "amount_minor" to amount,
                ),
            "confidence" to 0.97,
            "sensitivity" to "PERSONAL",
            "now" to now,
        )

    private fun record(
        id: String,
        merchantId: String,
        at: Long,
        sources: List<String>,
        now: Long,
        type: String = "PURCHASE_AT_MERCHANT",
        amountMinor: Long? = 420,
        currency: String? = "EUR",
        confidence: Double = 0.98,
    ) =
        op(
            "record",
            "id" to id,
            "merchantId" to merchantId,
            "occurredAt" to at,
            "eventType" to type,
            "amountMinor" to amountMinor,
            "currency" to currency,
            "confidence" to confidence,
            "sources" to sources,
            "now" to now,
        )

    private fun message(
        role: String,
        kind: String,
        text: String,
        merchantId: String? = null,
        evidence: List<String> = emptyList(),
        topic: String? = null,
        modelPhrased: Boolean = false,
    ) =
        linkedMapOf(
            "role" to role,
            "kind" to kind,
            "text" to text,
            "merchantId" to merchantId,
            "evidence" to evidence,
            "topic" to topic,
            "modelPhrased" to modelPhrased,
        )

    private fun trigger(name: String, table: String, event: String = "INSERT") =
        op(
            "sql",
            "sql" to
                "CREATE TRIGGER $name BEFORE $event ON $table BEGIN SELECT RAISE(ABORT, 'test failure'); END",
        )

    private fun drop(name: String) = op("sql", "sql" to "DROP TRIGGER $name")

    private val reads =
        listOf(op("relationships"), op("negatives"), op("pending"), op("intelligence"))

    private fun script(): List<Map<String, Any?>> {
        val ops = mutableListOf<Map<String, Any?>>()
        ops += merchant("merchant-a", "Coffee Lab", "CAFE")
        ops += merchant("merchant-b", "Blue Kite Bakery", "BAKERY")
        ops += merchant("merchant-c", "Quiet Books", null)
        for (i in 0..7) {
            val at = t0 - (84 - 7L * i) * day
            ops += ingest("routine-$i", at, t0)
            ops += record("routine-event-$i", "merchant-a", at, listOf("routine-$i"), t0)
        }
        ops += ingest("shared", t0 - 2 * day, t0, amount = "250")
        ops +=
            record(
                "bakery-event",
                "merchant-b",
                t0 - 2 * day,
                listOf("shared", "routine-7"),
                t0,
                type = "POSSIBLE_VISIT",
                amountMinor = null,
                currency = null,
                confidence = 0.6,
            )
        ops += op("recent", "limit" to 3)
        ops += op("recent", "limit" to 1000)
        ops += op("recent", "limit" to 0)
        ops += op("recent", "limit" to 1001)
        ops += op("history", "merchantId" to "merchant-a", "since" to t0 - 35 * day)
        ops += op("history", "merchantId" to "merchant-a", "since" to t0 - 35 * day + 1)
        ops += op("history", "merchantId" to "missing", "since" to 0L)
        ops += op("pending")
        ops += op("recomputePending", "now" to t0)
        ops += reads
        ops += op("one", "merchantId" to "merchant-a")
        ops += op("one", "merchantId" to "merchant-c")
        // Conversation: ordering, topic idempotency and evidence-backed deletion.
        ops +=
            op(
                "append",
                "now" to t0,
                "ids" to listOf("m1", "m2", "m3", "m4"),
                "messages" to
                    listOf(
                        message("USER", "QUESTION", "How often do I go?"),
                        message(
                            "AGENT",
                            "NUDGE",
                            "It's been a while.",
                            "merchant-a",
                            listOf("routine-3"),
                            "nudge:a",
                        ),
                        message("AGENT", "DIGEST", "Your week in brief."),
                        message(
                            "AGENT",
                            "ANSWER",
                            "About weekly.",
                            "merchant-b",
                            listOf("shared"),
                            modelPhrased = true,
                        ),
                    ),
            )
        ops +=
            op(
                "append",
                "now" to t0 + 1,
                "ids" to listOf("m5", "m6"),
                "messages" to
                    listOf(
                        message(
                            "AGENT",
                            "NUDGE",
                            "It's been a while.",
                            "merchant-a",
                            listOf("routine-3"),
                            "nudge:a",
                        ),
                        message("AGENT", "NOTE", "Noted."),
                    ),
            )
        ops +=
            op(
                "append",
                "now" to t0 + 2,
                "ids" to listOf("m7", "m8"),
                "messages" to
                    listOf(
                        message("USER", "QUESTION", "And the bakery?"),
                        message("AGENT", "ANSWER", "Unknown.", "merchant-b", listOf("missing")),
                    ),
            )
        ops += op("messages")
        ops += op("recentMessages", "limit" to 2)
        ops +=
            op(
                "unnotified",
                "kinds" to listOf("NUDGE", "DIGEST", "ANSWER", "QUESTION"),
                "since" to t0,
            )
        ops += op("unnotified", "kinds" to listOf("DIGEST"), "since" to t0 + 1)
        ops += op("markNotified", "id" to "agent-message:m2", "now" to t0 + 1000)
        ops += op("markNotified", "id" to "agent-message:m2", "now" to t0 + 5000)
        ops += op("markNotified", "id" to "agent-message:missing", "now" to t0 + 5000)
        ops += op("unnotified", "kinds" to listOf("NUDGE", "DIGEST"), "since" to t0)
        // Idempotent ingestion, conflicts and rejected derived writes.
        ops += ingest("routine-1", t0 - 77 * day, t0 + hour)
        ops += ingest("routine-1", t0 - 77 * day, t0, amount = "999")
        ops += record("routine-event-0", "merchant-a", t0, listOf("routine-0"), t0)
        ops += record("orphan-event", "merchant-a", t0, listOf("missing"), t0)
        ops += record("orphan-event", "missing", t0, listOf("routine-0"), t0)
        ops += record("orphan-event", "merchant-a", t0, emptyList(), t0)
        ops +=
            op(
                "replaceRelationship",
                "id" to "routine-event-1",
                "merchantId" to "merchant-c",
                "firstSeenAt" to t0 - day,
                "lastSeenAt" to t0,
                "relationshipType" to "NEW",
                "state" to "NEW",
                "confidence" to 0.5,
                "updatedAt" to t0,
                "features" to listOf(1, 1, 1, null, null, 5, 0.0),
                "sources" to listOf("routine-1"),
            )
        ops +=
            op(
                "replaceRelationship",
                "id" to "manual-c",
                "merchantId" to "merchant-c",
                "firstSeenAt" to t0 - day,
                "lastSeenAt" to t0 - day,
                "relationshipType" to "NEW",
                "state" to "NEW",
                "confidence" to 0.5,
                "updatedAt" to t0,
                "features" to listOf(1, 1, 1, null, null, 5, 0.0),
                "sources" to listOf("routine-1", "shared"),
            )
        // Replacing under a new ID drops the old record, features and provenance; same ID updates.
        ops +=
            op(
                "replaceRelationship",
                "id" to "manual-c2",
                "merchantId" to "merchant-c",
                "firstSeenAt" to t0 - day,
                "lastSeenAt" to t0 - day,
                "relationshipType" to "OCCASIONAL",
                "state" to "OCCASIONAL",
                "confidence" to 0.4,
                "updatedAt" to t0,
                "features" to listOf(1, 2, 2, 24.0, 0.0, null, 0.25),
                "sources" to listOf("shared"),
            )
        ops +=
            op(
                "replaceRelationship",
                "id" to "manual-c2",
                "merchantId" to "merchant-c",
                "firstSeenAt" to t0 - day,
                "lastSeenAt" to t0 - day,
                "relationshipType" to "OCCASIONAL",
                "state" to "LAPSED",
                "confidence" to 0.3,
                "updatedAt" to t0 + 1,
                "features" to listOf(0, 2, 2, 24.0, 0.0, null, 0.25),
                "sources" to listOf("shared", "routine-2"),
            )
        ops += op("relationships")
        // Equal timestamps order by ID.
        ops += ingest("tie-b", t0 - 3 * day, t0)
        ops += ingest("tie-a", t0 - 3 * day, t0)
        ops += op("recent", "limit" to 4)
        // Deletion: tombstones, invalidation, queueing, idempotency.
        ops += op("delete", "id" to "routine-0", "now" to t0 + hour)
        ops += reads
        ops += op("messages")
        ops += op("recomputePending", "now" to t0 + hour)
        ops += reads
        ops += op("delete", "id" to "routine-3", "now" to t0 + 2 * hour)
        ops += op("messages")
        ops += op("delete", "id" to "routine-7", "now" to t0 + 2 * hour)
        ops += op("delete", "id" to "routine-7", "now" to t0 + 3 * hour)
        ops += op("delete", "id" to "unknown", "now" to t0 + 3 * hour)
        ops += ingest("routine-7", t0, t0)
        ops += op("recent", "limit" to 100)
        ops += op("messages")
        ops += reads
        ops += op("recomputePending", "now" to t0 + 3 * hour)
        ops += reads
        ops += op("clearAnalysis", "merchantId" to "merchant-a")
        ops += op("messages")
        ops += op("recomputeAll", "now" to t0 + 200 * day)
        ops += reads
        ops += ingest("returned", t0 + 200 * day, t0 + 200 * day)
        ops +=
            record(
                "returned-event",
                "merchant-a",
                t0 + 200 * day,
                listOf("returned"),
                t0 + 200 * day,
            )
        // Presentation never mixes a pending purchase with the older conclusion.
        ops += op("intelligence")
        ops += op("recompute", "merchantId" to "merchant-a", "now" to t0 + 200 * day)
        ops += op("recompute", "merchantId" to "missing", "now" to t0 + 200 * day)
        ops += reads
        // Merchant catalog and explicit corrections.
        ops += op("addAlias", "alias" to "CAFE", "merchantId" to "missing")
        ops += op("addAlias", "alias" to "CAFE", "merchantId" to "merchant-a")
        ops += op("addAlias", "alias" to "CAFE", "merchantId" to "merchant-a")
        ops += op("addAlias", "alias" to "CAFE", "merchantId" to "merchant-b")
        ops += op("confirmAlias", "alias" to "PROCESSOR DESCRIPTOR", "merchantId" to "merchant-a")
        ops += op("confirmAlias", "alias" to "PROCESSOR DESCRIPTOR", "merchantId" to "merchant-a")
        ops += trigger("fail_alias", "merchant_aliases", "UPDATE")
        ops += op("confirmAlias", "alias" to "PROCESSOR DESCRIPTOR", "merchantId" to "merchant-b")
        ops += drop("fail_alias")
        ops += op("confirmAlias", "alias" to "PROCESSOR DESCRIPTOR", "merchantId" to "merchant-b")
        ops += op("confirmAlias", "alias" to "CAFE", "merchantId" to "merchant-a")
        ops += op("confirmAlias", "alias" to "OTHER", "merchantId" to "missing")
        ops += op("confirmAlias", "alias" to " ", "merchantId" to "merchant-a")
        ops += op("findByAlias", "alias" to "PROCESSOR DESCRIPTOR")
        ops += op("findByAlias", "alias" to "NONE")
        ops += op("find", "id" to "merchant-b")
        ops += merchant("merchant-a", "Coffee Lab Nicosia", "CAFE")
        ops += op("catalog")
        ops += reads
        // Late SQL failures roll back the whole transaction.
        ops += trigger("reject_edge", "provenance_edges")
        ops += op("recompute", "merchantId" to "merchant-a", "now" to t0 + 201 * day)
        ops += record("late-event", "merchant-a", t0 + 201 * day, listOf("returned"), t0)
        ops += drop("reject_edge")
        ops += trigger("reject_queue", "pending_recomputations")
        ops += op("delete", "id" to "returned", "now" to t0 + 201 * day)
        ops += drop("reject_queue")
        ops += trigger("reject_negative", "negative_events")
        ops += op("recompute", "merchantId" to "merchant-a", "now" to t0 + 230 * day)
        ops += drop("reject_negative")
        ops += op("recompute", "merchantId" to "merchant-a", "now" to t0 + 230 * day)
        ops += reads
        // Egress audit is append-only.
        ops +=
            op(
                "audit",
                "id" to "a1",
                "now" to t0,
                "purpose" to "MERCHANT_DELIVERY",
                "destination" to "MERCHANT",
                "payload" to "REVIEWED_SUMMARY",
                "decision" to "ASK_USER",
                "reason" to "USER_APPROVAL_REQUIRED",
                "campaignId" to "campaign-1",
            )
        ops +=
            op(
                "audit",
                "id" to "a1",
                "now" to t0,
                "purpose" to "MERCHANT_DELIVERY",
                "destination" to "MERCHANT",
                "payload" to "REVIEWED_SUMMARY",
                "decision" to "ALLOW",
                "reason" to "EXPLICIT_CONSENT",
                "campaignId" to null,
            )
        ops +=
            op(
                "audit",
                "id" to "a2",
                "now" to t0 + 1,
                "purpose" to "ANALYTICS",
                "destination" to "ANALYTICS",
                "payload" to "PRIVACY_SAFE_METRIC",
                "decision" to "DENY",
                "reason" to "DEFAULT_DENY",
                "campaignId" to null,
            )
        ops += op("auditRecent", "limit" to 10)
        // Deleting everything leaves only tombstones and an empty graph.
        for (id in listOf("routine-1", "routine-2", "routine-4", "routine-5", "routine-6")) ops +=
            op("delete", "id" to id, "now" to t0 + 231 * day)
        ops += op("delete", "id" to "shared", "now" to t0 + 231 * day)
        ops += op("delete", "id" to "returned", "now" to t0 + 231 * day)
        ops += op("recomputePending", "now" to t0 + 231 * day)
        ops += reads
        ops += op("messages")
        return ops
    }

    private lateinit var db: PersonalAgentDatabase

    private fun clock(ms: Any?) =
        Clock.fixed(Instant.ofEpochMilli((ms as Number).toLong()), ZoneOffset.UTC)

    private fun ms(v: Any?) = Instant.ofEpochMilli((v as Number).toLong())

    @Suppress("UNCHECKED_CAST") private fun strings(v: Any?) = v as List<String>

    private fun obsRow(o: Observation) =
        listOf(
            o.candidate.id,
            o.candidate.source.name,
            o.candidate.occurredAt.toEpochMilli(),
            o.candidate.sourcePackage,
            o.candidate.normalized.toSortedMap().map { listOf(it.key, it.value) },
            o.candidate.confidence,
            o.candidate.sensitivity.name,
            o.receivedAt.toEpochMilli(),
        )

    private fun eventRow(e: MerchantEvent) =
        listOf(
            e.id,
            e.merchantId,
            e.occurredAt.toEpochMilli(),
            e.eventType.name,
            e.amountMinor,
            e.currency,
            e.confidence,
            e.observationIds.sorted(),
        )

    private fun relationshipRow(r: MerchantRelationship) =
        listOf(
            r.id,
            r.merchantId,
            r.firstSeenAt.toEpochMilli(),
            r.lastSeenAt.toEpochMilli(),
            r.relationshipType.name,
            r.state.name,
            r.confidence,
            r.updatedAt.toEpochMilli(),
            r.features.let {
                listOf(
                    it.eventCount30d,
                    it.eventCount90d,
                    it.eventCount365d,
                    it.medianIntervalHours,
                    it.intervalMadHours,
                    it.dominantDayOfWeek,
                    it.regularityScore,
                )
            },
            r.observationIds.sorted(),
        )

    private fun negativeRow(n: NegativeEvent) =
        listOf(
            n.id,
            n.merchantId,
            n.expectedAt.toEpochMilli(),
            n.evaluatedAt.toEpochMilli(),
            n.expectedIntervalHours,
            n.gapHours,
            n.confidence,
            n.severity.name,
            n.observationIds.sorted(),
        )

    private fun merchantRow(m: Merchant) =
        listOf(
            m.id,
            m.displayName,
            m.normalizedName,
            m.category,
            m.externalRef,
            m.resolutionConfidence,
            m.userConfirmed,
        )

    private fun messageRow(m: AgentMessage) =
        listOf(
            m.id,
            m.role.name,
            m.kind.name,
            m.text,
            m.merchantId,
            m.topic,
            m.modelPhrased,
            m.createdAt.toEpochMilli(),
        )

    @Suppress("UNCHECKED_CAST")
    private suspend fun run(o: Map<String, Any?>): Any? {
        val observations = RoomObservationRepository(db, clock(o["now"] ?: 0L))
        val merchants = RoomMerchantRepository(db)
        val relationships = RoomRelationshipRepository(db)
        val habits = RoomHabitRecomputation(db, clock(o["now"] ?: 0L))
        return when (o["op"]) {
            "saveMerchant" ->
                merchants.save(
                    Merchant(
                        o["id"] as String,
                        o["displayName"] as String,
                        o["normalizedName"] as String,
                        o["category"] as String?,
                        resolutionConfidence = o["resolutionConfidence"] as Double,
                    )
                )
            "ingest" ->
                observations.ingest(
                    ObservationCandidate(
                        o["id"] as String,
                        SignalSource.valueOf(o["source"] as String),
                        ms(o["occurredAt"]),
                        o["sourcePackage"] as String?,
                        o["normalized"] as Map<String, String>,
                        o["confidence"] as Double,
                        Sensitivity.valueOf(o["sensitivity"] as String),
                    )
                )
            "delete" -> observations.delete(o["id"] as String)
            "recent" -> observations.recent(o["limit"] as Int).first().map(::obsRow)
            "record" ->
                RoomMerchantEventRepository(db, clock(o["now"]))
                    .record(
                        MerchantEvent(
                            o["id"] as String,
                            o["merchantId"] as String,
                            ms(o["occurredAt"]),
                            EventType.valueOf(o["eventType"] as String),
                            (o["amountMinor"] as Number?)?.toLong(),
                            o["currency"] as String?,
                            o["confidence"] as Double,
                            strings(o["sources"]).toSet(),
                        )
                    )
            "history" ->
                RoomMerchantEventRepository(db)
                    .history(o["merchantId"] as String, ms(o["since"]))
                    .map(::eventRow)
            "replaceRelationship" -> {
                val f = o["features"] as List<Any?>
                relationships.replace(
                    MerchantRelationship(
                        o["id"] as String,
                        o["merchantId"] as String,
                        ms(o["firstSeenAt"]),
                        ms(o["lastSeenAt"]),
                        RelationshipType.valueOf(o["relationshipType"] as String),
                        RelationshipState.valueOf(o["state"] as String),
                        o["confidence"] as Double,
                        ms(o["updatedAt"]),
                        RelationshipFeatures(
                            f[0] as Int,
                            f[1] as Int,
                            f[2] as Int,
                            f[3] as Double?,
                            f[4] as Double?,
                            f[5] as Int?,
                            f[6] as Double,
                        ),
                        strings(o["sources"]).toSet(),
                    )
                )
            }
            "relationships" -> relationships.all().first().map(::relationshipRow)
            "one" -> relationships.one(o["merchantId"] as String).first()?.let(::relationshipRow)
            "negatives" -> habits.negativeEvents().first().map(::negativeRow)
            "pending" ->
                db.provenance().pending().map {
                    listOf(it.merchantId, it.requestedAt.toEpochMilli())
                }
            "recompute" -> habits.recompute(o["merchantId"] as String)
            "recomputePending" -> habits.recomputePending()
            "recomputeAll" -> habits.recomputeAll()
            "clearAnalysis" -> GraphTransactions(db).clearAnalysis(o["merchantId"] as String)
            "intelligence" ->
                RoomIntelligenceRepository(db).observe().first().map { e ->
                    listOf(
                        merchantRow(e.merchant),
                        relationshipRow(e.relationship),
                        e.events.map(::eventRow),
                        e.observations.map(::obsRow),
                        e.negativeEvent?.let(::negativeRow),
                    )
                }
            "addAlias" ->
                merchants.addAlias(MerchantAlias(o["alias"] as String, o["merchantId"] as String))
            "confirmAlias" ->
                merchants.confirmAlias(o["alias"] as String, o["merchantId"] as String)
            "findByAlias" -> merchants.findByAlias(o["alias"] as String)?.let(::merchantRow)
            "find" -> merchants.find(o["id"] as String)?.let(::merchantRow)
            "catalog" ->
                merchants.snapshot().let { c ->
                    linkedMapOf(
                        "merchants" to c.merchants.map(::merchantRow),
                        "aliases" to
                            c.aliases.map {
                                listOf(
                                    it.normalizedAlias,
                                    it.merchantId,
                                    it.version,
                                    it.userConfirmed,
                                )
                            },
                    )
                }
            "append" -> {
                val ids = ArrayDeque(strings(o["ids"]))
                RoomAgentConversationRepository(db, clock(o["now"])) { ids.removeFirst() }
                    .append(
                        (o["messages"] as List<Map<String, Any?>>).map {
                            AgentMessageDraft(
                                AgentRole.valueOf(it["role"] as String),
                                AgentMessageKind.valueOf(it["kind"] as String),
                                it["text"] as String,
                                it["merchantId"] as String?,
                                strings(it["evidence"]).toSet(),
                                it["topic"] as String?,
                                it["modelPhrased"] as Boolean,
                            )
                        }
                    )
            }
            "messages" ->
                RoomAgentConversationRepository(db, clock(0L)).observe().first().map(::messageRow)
            "recentMessages" ->
                RoomAgentConversationRepository(db, clock(0L))
                    .recent(o["limit"] as Int)
                    .map(::messageRow)
            "unnotified" ->
                RoomAgentConversationRepository(db, clock(0L))
                    .unnotified(
                        strings(o["kinds"]).map { AgentMessageKind.valueOf(it) }.toSet(),
                        ms(o["since"]),
                    )
                    .map(::messageRow)
            "markNotified" ->
                RoomAgentConversationRepository(db, clock(o["now"])).markNotified(o["id"] as String)
            "audit" ->
                db.audit()
                    .insert(
                        EgressAuditEntity(
                            o["id"] as String,
                            ms(o["now"]),
                            o["purpose"] as String,
                            o["destination"] as String,
                            o["payload"] as String,
                            o["decision"] as String,
                            o["reason"] as String,
                            o["campaignId"] as String?,
                        )
                    )
            "auditRecent" ->
                db.audit().recent(o["limit"] as Int).first().map {
                    listOf(
                        it.id,
                        it.occurredAt.toEpochMilli(),
                        it.purpose,
                        it.destinationClass,
                        it.payloadClass,
                        it.decision,
                        it.reasonCode,
                        it.campaignId,
                    )
                }
            "sql" -> db.openHelper.writableDatabase.execSQL(o["sql"] as String)
            else -> error("Unknown op ${o["op"]}")
        }.takeUnless { it is Unit }
    }

    private fun tables(): List<String> =
        db.openHelper.readableDatabase
            .query(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('android_metadata', 'room_master_table', 'sqlite_sequence') ORDER BY name"
            )
            .use { c -> buildList { while (c.moveToNext()) add(c.getString(0)) } }

    private fun value(c: Cursor, i: Int, column: String): Any? =
        when (c.getType(i)) {
            Cursor.FIELD_TYPE_NULL -> null
            Cursor.FIELD_TYPE_INTEGER -> c.getLong(i)
            Cursor.FIELD_TYPE_FLOAT -> c.getDouble(i)
            Cursor.FIELD_TYPE_BLOB -> c.getBlob(i).joinToString("") { "%02x".format(it) }
            else ->
                if (column == "normalizedPayloadJson")
                    NormalizedPayloadCodec.decode(c.getString(i)).toSortedMap().map {
                        listOf(it.key, it.value)
                    }
                else c.getString(i)
        }

    /** Every table's rows, sorted canonically so the dump does not depend on rowid order. */
    private fun dump(): Map<String, Any?> =
        tables().associateWith { table ->
            db.openHelper.readableDatabase.query("SELECT * FROM `$table`").use { c ->
                buildList {
                        while (c.moveToNext()) add(
                            List(c.columnCount) { value(c, it, c.getColumnName(it)) }
                        )
                    }
                    .sortedBy { GoldenFixtures.json(it) }
            }
        }

    @Test
    fun goldenFixtureMatchesTheRoomStorage() = runBlocking {
        db =
            Room.inMemoryDatabaseBuilder(
                    ApplicationProvider.getApplicationContext(),
                    PersonalAgentDatabase::class.java,
                )
                .build()
        try {
            val schema =
                db.openHelper.readableDatabase
                    .query(
                        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT IN ('android_metadata', 'room_master_table') ORDER BY name"
                    )
                    .use { c ->
                        buildList { while (c.moveToNext()) add(List(4) { c.getString(it) }) }
                    }
            val columns =
                tables().associateWith { table ->
                    db.openHelper.readableDatabase.query("SELECT * FROM `$table` LIMIT 0").use {
                        it.columnNames.toList()
                    }
                }
            var previous: Map<String, Any?>? = null
            val steps =
                script().map { o ->
                    var error = false
                    val result =
                        try {
                            run(o)
                        } catch (_: Exception) {
                            error = true
                            null
                        }
                    // Tables are recorded only when they changed (null = same as the previous
                    // step).
                    val tables = dump()
                    val changed = tables.takeIf { it != previous }
                    previous = tables
                    linkedMapOf(
                        "op" to o,
                        "error" to error,
                        "result" to result,
                        "tables" to changed,
                    )
                }
            GoldenFixtures.check(
                "storage.json",
                linkedMapOf(
                    "comment" to
                        "Generated from the Room reference by StorageGoldenExport (data:relationships). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                    "version" to 1,
                    "schemaVersion" to 5,
                    "schema" to schema,
                    "columns" to columns,
                    "steps" to steps,
                ),
            )
        } finally {
            db.close()
        }
    }
}
