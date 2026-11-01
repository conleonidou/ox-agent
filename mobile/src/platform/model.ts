import OxModel, { type ModelAvailability } from '../../modules/ox-model';
import type { OxModel as Model } from '@/core/agent';

export type { ModelAvailability };

/** Apple Intelligence's on-device model, or why it cannot be used on this iPhone right now. */
export const modelAvailability = (): ModelAvailability => {
  try {
    return OxModel.availability();
  } catch {
    return 'unsupported';
  }
};

/**
 * OX's model through the ox-model Swift module. Every failure becomes null, so the core falls back
 * to its deterministic answer or leaves a message unresolved.
 */
export const deviceModel: Model = {
  respond: async (instructions, question) => {
    if (modelAvailability() !== 'available') return null;
    try {
      return await OxModel.respond(instructions, question);
    } catch {
      return null;
    }
  },
  proposePurchase: async (instructions, message) => {
    if (modelAvailability() !== 'available') return null;
    try {
      return await OxModel.proposePurchase(instructions, message);
    } catch {
      return null;
    }
  },
};
