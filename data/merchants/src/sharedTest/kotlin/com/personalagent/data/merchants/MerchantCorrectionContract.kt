package com.personalagent.data.merchants

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.core.model.Merchant
import com.personalagent.domain.merchantresolver.*
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

abstract class MerchantCorrectionContract {
    @Test
    fun correctionIsAtomicVersionedAndSurvivesReopen() = runTest {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val name = "merchant-correction-test.db"
        context.deleteDatabase(name)
        fun open() = Room.databaseBuilder(context, PersonalAgentDatabase::class.java, name).build()
        var db = open()
        try {
            var repository = RoomMerchantRepository(db)
            for (id in listOf("one", "two")) repository.save(
                Merchant(id, id, id.uppercase(), resolutionConfidence = .9)
            )
            var resolver = DeterministicMerchantResolver(repository)
            resolver.confirm("processor descriptor", "one")
            resolver.confirm("PROCESSOR DESCRIPTOR", "one")
            assertEquals(1, repository.snapshot().aliases.single().version)
            db.close()
            db = open()
            repository = RoomMerchantRepository(db)
            resolver = DeterministicMerchantResolver(repository)
            val resolved = resolver.resolve("processor descriptor", ResolutionContext())
            assertEquals("one", resolved.merchant?.id)
            assertEquals("USER_CONFIRMED_ALIAS", resolved.reason)
            assertTrue(repository.find("one")!!.userConfirmed)
            db.openHelper.writableDatabase.execSQL(
                "CREATE TRIGGER fail_alias BEFORE UPDATE ON merchant_aliases BEGIN SELECT RAISE(ABORT, 'test failure'); END"
            )
            try {
                resolver.confirm("processor descriptor", "two")
                fail("Expected alias update to fail")
            } catch (_: android.database.sqlite.SQLiteException) {}
            assertFalse(repository.find("two")!!.userConfirmed)
            assertEquals("one", repository.snapshot().aliases.single().merchantId)
            db.openHelper.writableDatabase.execSQL("DROP TRIGGER fail_alias")
            resolver.confirm("processor descriptor", "two")
            assertEquals(2, repository.snapshot().aliases.single().version)
            assertTrue(repository.find("two")!!.userConfirmed)
            assertEquals(
                "two",
                resolver.resolve("PROCESSOR DESCRIPTOR", ResolutionContext()).merchant?.id,
            )
            try {
                resolver.confirm("processor descriptor", "missing")
                fail()
            } catch (_: IllegalArgumentException) {}
            assertEquals("two", repository.snapshot().aliases.single().merchantId)
        } finally {
            db.close()
            context.deleteDatabase(name)
        }
    }
}
