package com.personalagent.data.observations

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.benchmark.*
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.core.model.SignalSource
import java.time.Clock
import java.time.ZoneOffset
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

abstract class FixtureStorageContract {
    @Test
    fun fixtureSurvivesReopenAndIdempotentReplayWithoutRawText() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val name = "fixture-replay-test.db"
        context.deleteDatabase(name)
        fun open() = Room.databaseBuilder(context, PersonalAgentDatabase::class.java, name).build()
        val scenario = SyntheticFixtures.bundled("coffee-lab-weekly")
        val clock = Clock.fixed(scenario.endAt, ZoneOffset.UTC)
        var db = open()
        try {
            val first = RoomObservationRepository(db, clock)
            FixtureReplay(first).replay(scenario, scenario.checkpoints[3])
            assertEquals(4, first.recent(100).first().size)
            db.close()
            db = open()
            val repository = RoomObservationRepository(db, clock)
            val replay = FixtureReplay(repository)
            replay.replay(scenario, scenario.endAt)
            val original = repository.recent(100).first()
            replay.replay(scenario, scenario.endAt)
            assertEquals(original, repository.recent(100).first())
            assertEquals(8, original.size)
            assertTrue(
                original.all {
                    it.candidate.source == SignalSource.SYNTHETIC && it.receivedAt == scenario.endAt
                }
            )
            assertEquals(
                scenario.transactions.map { it.occurredAt }.reversed(),
                original.map { it.candidate.occurredAt },
            )
            db.openHelper.readableDatabase
                .query("SELECT rawTextCiphertext, normalizedPayloadJson FROM observations")
                .use { cursor ->
                    while (cursor.moveToNext()) {
                        assertTrue(cursor.isNull(0))
                        assertFalse(cursor.getString(1).contains("*1234"))
                        assertFalse(cursor.getString(1).contains("Card purchase"))
                    }
                }
        } finally {
            db.close()
            context.deleteDatabase(name)
        }
    }
}
