package com.personalagent.core.testing

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

class MutableClockTest {
    @Test
    fun advancesWithoutWallClockOrSleeping() {
        val start = Instant.parse("2026-01-02T10:00:00Z")
        val clock = MutableClock(start)
        clock.advance(Duration.ofDays(35))
        assertEquals(start.plus(Duration.ofDays(35)), clock.instant())
        assertEquals(ZoneOffset.UTC, clock.zone)
    }

    @Test
    fun zoneViewSharesTimeWithoutChangingInstant() {
        val start = Instant.parse("2026-03-29T00:30:00Z")
        val clock = MutableClock(start)
        val local = clock.withZone(ZoneId.of("Asia/Nicosia"))
        assertEquals(start, local.instant())
        clock.advance(Duration.ofHours(2))
        assertEquals(clock.instant(), local.instant())
        assertEquals(ZoneId.of("Asia/Nicosia"), local.zone)
    }
}
