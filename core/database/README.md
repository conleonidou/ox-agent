# core:database

Implemented in PR-002. See [storage decisions](../../docs/PR-002-plan.md) and the migration strategy in core/database/schemas/README.md. Domain interfaces are JVM-only; Room infrastructure stays outside domain code.

PR-007 exports schema v2 and registers the explicit 1→2 migration. The new negative_events table is a child of derived_records; observation deletion therefore invalidates negative facts through the same provenance graph as relationships and events. See [schema history](schemas/README.md). GraphTransactions.recomputeMerchant wraps the read/compute/replace operation and pending-marker removal in one transaction.
