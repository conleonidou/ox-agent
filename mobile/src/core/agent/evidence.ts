import type { IntelligenceEntry } from '../model';

/**
 * Preconditions every local conclusion shares, ported from the Kotlin reference (domain:offers,
 * LocalEvidence). The confidence floor is the merchant-resolution threshold and must not be lowered.
 */
export const MIN_EVIDENCE_CONFIDENCE = 0.8;

export type UnresolvedReason = 'LOW_CONFIDENCE' | 'PROVENANCE_MISMATCH' | 'SYNTHETIC_EVIDENCE';

/** Why the entry's evidence is too weak to conclude anything, or null when it is reliable. */
export function checkEvidence(entry: IntelligenceEntry, sample: boolean): UnresolvedReason | null {
  const r = entry.relationship;
  if (r.confidence < MIN_EVIDENCE_CONFIDENCE) return 'LOW_CONFIDENCE';
  const observed = new Set(entry.observations.map((o) => o.candidate.id));
  const claimed = new Set(r.observationIds);
  if (observed.size !== claimed.size || [...observed].some((id) => !claimed.has(id))) return 'PROVENANCE_MISMATCH';
  if (!sample && entry.observations.some((o) => o.candidate.source === 'SYNTHETIC')) return 'SYNTHETIC_EVIDENCE';
  return null;
}
