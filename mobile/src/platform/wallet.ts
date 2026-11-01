import { requireNativeModule, type EventSubscription } from 'expo';

/**
 * An item queued by an App Intent (intents/OxIntentsModule.swift): an Apple Pay purchase from "Record
 * Apple Pay purchase" (entries from before bank messages have no `kind`), or a bank text message from
 * "Record bank message".
 */
export type PendingPurchase = Readonly<
  | { kind?: 'wallet'; id: string; merchant: string; amount: string; receivedAt: number }
  | { kind: 'message'; id: string; text: string; receivedAt: number }
>;

type OxIntentsModule = {
  /** Purchases waiting to be recorded, oldest first. */
  pendingPurchases(): PendingPurchase[];
  /** Removes purchases that were recorded or rejected for good. */
  removePurchases(ids: string[]): void;
  addListener(event: 'onPurchase', listener: () => void): EventSubscription;
};

export const OxIntents = requireNativeModule<OxIntentsModule>('OxIntents');
