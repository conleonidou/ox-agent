import OxCrypto from '../../modules/ox-crypto';
import type { CatalogPartner } from '@/core/leads/catalog';
import { canonicalJson, payloadDigest, type DeletionPayloadV1, type LeadPayloadV1 } from '@/core/leads/payload';

/** A payload sealed to one partner, with the digest the Privacy Gate and consent bind to. */
export type SealedPayload = Readonly<{ partnerId: string; digest: string; encapsulatedKey: string; ciphertext: string }>;

/**
 * Seals the exact canonical bytes that were digested to the partner's catalog key (HPKE, in
 * ox-crypto). Only the partner can open it; a later slice hands it to transport after a gate ALLOW.
 */
export function seal(payload: LeadPayloadV1 | DeletionPayloadV1, partner: CatalogPartner): SealedPayload {
  if (payload.partnerId !== partner.id) throw new RangeError('The payload is for another partner');
  const sealed = OxCrypto.sealLead(canonicalJson(payload), partner.leadKey, partner.id);
  return { partnerId: partner.id, digest: payloadDigest(payload), ...sealed };
}
