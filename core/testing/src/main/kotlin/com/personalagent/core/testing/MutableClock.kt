package com.personalagent.core.testing

import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.concurrent.atomic.AtomicReference

/** Shared deterministic test time; changing zones preserves the same timeline. */
public class MutableClock
private constructor(private val current: AtomicReference<Instant>, private val zoneId: ZoneId) :
    Clock() {
    public constructor(
        initial: Instant,
        zone: ZoneId = ZoneOffset.UTC,
    ) : this(AtomicReference(initial), zone)

    override fun instant(): Instant = current.get()

    override fun getZone(): ZoneId = zoneId

    override fun withZone(zone: ZoneId): Clock = MutableClock(current, zone)

    public fun advance(duration: Duration) {
        current.updateAndGet { it.plus(duration) }
    }
}
