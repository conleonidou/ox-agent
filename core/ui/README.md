# core:ui

Shared Compose theme and deterministic presentation helpers for PR-008. Display dates are explicitly UTC; recency is calculated at the stored relationship evaluation time. Unknown cadence remains unknown, purchase evidence is not labelled as a verified physical visit, and confidence is labelled heuristic. Explanations reuse RelationshipEngine analysis and thresholds with the persisted evaluation clock and supporting event set.

Feature screens accept immutable snapshots and callbacks. App owns lifecycle-aware collection, navigation and error/retry state. The evidence list is lazy and bounded to 760 dp on wider windows. State labels convey meaning without relying on color. Presentation helper tests cover sparse evidence, elapsed time and exact lapse explanations.

Historical-prefix calculation remains suited to the small pilot histories described in domain/habits. Larger histories will need background precomputation or caching before a broad pilot.
