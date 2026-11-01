import { requireNativeModule } from 'expo';

export type ModelAvailability =
  | 'available'
  | 'deviceNotEligible'
  | 'appleIntelligenceNotEnabled'
  | 'modelNotReady'
  | 'unavailable'
  | 'unsupported';

type OxModelModule = {
  availability(): ModelAvailability;
  /** Rejects when the model is unavailable or refuses (for example its safety guardrails). */
  respond(instructions: string, prompt: string): Promise<string>;
  proposePurchase(
    instructions: string,
    message: string,
  ): Promise<{ isPurchase: boolean; merchant: string; amount: string; currency: string }>;
};

export default requireNativeModule<OxModelModule>('OxModel');
