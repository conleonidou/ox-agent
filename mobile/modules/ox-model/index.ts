import { requireNativeModule } from 'expo';

export type ModelAvailability =
  | 'available'
  | 'deviceNotEligible'
  | 'notEnabled'
  | 'modelNotReady'
  | 'modelMissing'
  | 'unavailable'
  | 'unsupported';

/** `system`: the model built into iOS. `ox`: the OX model bundled with the app (docs/ox-model-design.md). */
export type ModelBackend = 'system' | 'ox';

type OxModelModule = {
  /** For `backend`, or the build's default when omitted. */
  availability(backend?: ModelBackend): ModelAvailability;
  /** The backend the build uses by default (`OXModelBackend` in Info.plist). */
  defaultBackend(): ModelBackend;
  /** The app's memory footprint in megabytes (Model check screen). */
  memoryFootprintMB(): number;
  /** Releases the OX model from memory (Model check screen). */
  release(): Promise<void>;
  /** Rejects when the model is unavailable, refuses (for example its safety guardrails) or runs out of time. */
  respond(instructions: string, prompt: string, backend?: ModelBackend): Promise<string>;
  proposePurchase(
    instructions: string,
    message: string,
    backend?: ModelBackend,
  ): Promise<{ isPurchase: boolean; merchant: string; amount: string; currency: string }>;
};

export default requireNativeModule<OxModelModule>('OxModel');
