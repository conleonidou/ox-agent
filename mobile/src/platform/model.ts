import OxModel, { type ModelAvailability, type ModelBackend } from '../../modules/ox-model';
import { MESSAGE_LINE_INSTRUCTIONS, type OxModel as Model } from '@/core/agent';
import { parsePurchaseLine } from '@/core/transactions/message';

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
 * deterministic answer or leaves a message unresolved. The OX model reads bank messages as one line
 * of plain text, split by parsePurchaseLine (docs/ox-model-design.md, section 3); the system model
 * fills the structure directly.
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
        if ((backend ?? OxModel.defaultBackend()) === 'ox') {
          return parsePurchaseLine(await OxModel.respond(MESSAGE_LINE_INSTRUCTIONS, message, 'ox'));
        }
        return await OxModel.proposePurchase(instructions, message, backend);
      } catch {
        return null;
      }
    },
  };
}

export const deviceModel: Model = modelFor();
