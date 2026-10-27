# data:relationships

Implemented in PR-002. See [storage decisions](../../docs/PR-002-plan.md) and the migration strategy in core/database/schemas/README.md. Domain interfaces are JVM-only; Room infrastructure stays outside domain code.

PR-007 adds RoomHabitRecomputation, which computes from complete active event history using one captured clock instant per merchant. It replaces the relationship and negative fact and clears pending work in one Room transaction. Repository event writes enqueue affected merchants atomically and invoke an optional scheduling callback after commit. Negative facts are exposed as a Flow and cascade on provenance deletion. Shared host/device tests cover repeat recomputation, return purchases, evidence deletion, queue recovery and rollback on a late negative-event insert failure.

PR-008 adds RoomIntelligenceRepository. Its infrastructure reader observes Room invalidations and reads merchant, relationship/features, supporting events, observations and negative facts in a single transaction. Events awaiting recomputation are excluded until their observations support the displayed relationship. The shared suite checks deletion-driven Flow updates and prevents mixing a pending return purchase with an older lapse conclusion.
