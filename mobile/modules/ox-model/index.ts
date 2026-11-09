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

/** `think`: let the OX model reason before it answers (place proposals only); off by default. */
export type RespondOptions = { think?: boolean };

/** The OX model's last request (Model check): tokens generated, reasoning included, and time. */
export type ModelRun = { think: boolean; tokens: number; millis: number; ceiling: boolean; cancelled: boolean };

type OxModelModule = {
  /** For `backend`, or the build's default when omitted. */
  availability(backend?: ModelBackend): ModelAvailability;
  /** The backend the build uses by default (`OXModelBackend` in Info.plist). */
  defaultBackend(): ModelBackend;
  /** The app's memory footprint in megabytes (Model check screen). */
  memoryFootprintMB(): number;
  /** Releases the OX model from memory (Model check screen). */
  release(): Promise<void>;
  /**
   * Rejects when the model is unavailable, refuses (for example its safety guardrails) or runs out of
   * time. A `think` request is background work: any other request stops it, and it rejects with code
   * `ERR_MODEL_CANCELLED`.
   */
  respond(instructions: string, prompt: string, backend?: ModelBackend, options?: RespondOptions): Promise<string>;
  /** The OX model's last request, or null before any (Model check screen). */
  lastRun(): Promise<ModelRun | null>;
  proposePurchase(
    instructions: string,
    message: string,
    backend?: ModelBackend,
  ): Promise<{ isPurchase: boolean; merchant: string; amount: string; currency: string }>;
};

export default requireNativeModule<OxModelModule>('OxModel');
