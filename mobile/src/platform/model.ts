import OxModel, { type ModelAvailability, type ModelBackend } from '../../modules/ox-model';
import { MERCHANT_INSTRUCTIONS, ModelCancelledError, type OxModel as Model } from '@/core/agent';
import { proposalFromMerchant } from '@/core/transactions/message';

export type { ModelAvailability, ModelBackend };

const availability = (backend: ModelBackend): ModelAvailability => {
  try {
    return OxModel.availability(backend);
  } catch {
    return 'unsupported';
  }
};

/**
 * The backend OX uses: the build's default (the OX model), or the built-in model when the OX model
 * can't run here (an iPhone below iOS 27, or a build without its weights).
 */
export function activeBackend(): ModelBackend {
  let preferred: ModelBackend = 'system';
  try {
    preferred = OxModel.defaultBackend();
  } catch {
    // An app without the native module behaves as before: the built-in model.
  }
  return preferred === 'ox' && availability('ox') !== 'available' ? 'system' : preferred;
}

/** Whether OX's on-device model can be used on this iPhone right now, or why not. */
export const modelAvailability = (backend?: ModelBackend): ModelAvailability => availability(backend ?? activeBackend());

/**
 * OX's model through the ox-model Swift module: the active backend, or the one named (the
 * Model check screen compares both). Every failure becomes null, so the core falls back to its
 * deterministic answer or leaves a message unresolved. The OX model only names the merchant of a bank
 * message; fixed rules read the amount and currency (docs/ox-model-design.md, section 3). The system
 * model fills the structure directly.
 */
const isCancelled = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ERR_MODEL_CANCELLED';

export function modelFor(backend?: ModelBackend): Model {
  return {
    respond: async (instructions, question, options) => {
      if (modelAvailability(backend) !== 'available') return null;
      try {
        return await OxModel.respond(instructions, question, backend ?? activeBackend(), options?.think === true ? { think: true } : undefined);
      } catch (e) {
        // A place proposal stopped so the person's request could run: the caller asks again later.
        if (options?.think === true && isCancelled(e)) throw new ModelCancelledError();
        return null;
      }
    },
    proposePurchase: async (instructions, message) => {
      if (modelAvailability(backend) !== 'available') return null;
      try {
        if ((backend ?? activeBackend()) === 'ox') {
          return proposalFromMerchant(message, await OxModel.respond(MERCHANT_INSTRUCTIONS, message, 'ox'));
        }
        return await OxModel.proposePurchase(instructions, message, backend ?? activeBackend());
      } catch {
        return null;
      }
    },
  };
}

export const deviceModel: Model = modelFor();
