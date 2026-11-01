import { requireNativeModule, type EventSubscription } from 'expo';

/** A purchase queued by the "Record Apple Pay purchase" App Intent (intents/OxIntentsModule.swift). */
export type PendingPurchase = Readonly<{ id: string; merchant: string; amount: string; receivedAt: number }>;

type OxIntentsModule = {
  /** Purchases waiting to be recorded, oldest first. */
  pendingPurchases(): PendingPurchase[];
  /** Removes purchases that were recorded or rejected for good. */
  removePurchases(ids: string[]): void;
  addListener(event: 'onPurchase', listener: () => void): EventSubscription;
};

export const OxIntents = requireNativeModule<OxIntentsModule>('OxIntents');
