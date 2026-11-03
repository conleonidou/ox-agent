import OxModel, { type ModelAvailability, type ModelBackend } from '../../modules/ox-model';
import type { OxModel as Model } from '@/core/agent';

export type { ModelAvailability, ModelBackend };

/** Whether OX's on-device model can be used on this iPhone right now, or why not. */
export const modelAvailability = (backend?: ModelBackend): ModelAvailability => {
  try {
    return OxModel.availability(backend);
  } catch {
    return 'unsupported';
  }
};

/**
 * OX's model through the ox-model Swift module: the build's default backend, or the one named (the
 * Model check screen compares both). Every failure becomes null, so the core falls back to its
 * deterministic answer or leaves a message unresolved.
 */
export function modelFor(backend?: ModelBackend): Model {
  return {
    respond: async (instructions, question) => {
      if (modelAvailability(backend) !== 'available') return null;
      try {
        return await OxModel.respond(instructions, question, backend);
      } catch {
        return null;
      }
    },
    proposePurchase: async (instructions, message) => {
      if (modelAvailability(backend) !== 'available') return null;
      try {
        return await OxModel.proposePurchase(instructions, message, backend);
      } catch {
        return null;
      }
    },
  };
}

export const deviceModel: Model = modelFor();
