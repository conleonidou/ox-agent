import { requireNativeModule, type EventSubscription } from 'expo';

export type VisitAuthorization = 'notDetermined' | 'whenInUse' | 'always' | 'denied' | 'restricted';

/** A completed visit as iOS reported it: full-precision degrees, and the same position × 10^4, rounded. */
export type PendingVisit = Readonly<{
  id: string;
  arrival: number;
  departure: number;
  latE4: number;
  lonE4: number;
  /** Absent for visits iOS delivered before full precision was stored. */
  lat?: number;
  lon?: number;
  accuracyM: number;
  receivedAt: number;
}>;

export type VisitStatus = Readonly<{
  authorization: VisitAuthorization;
  /** Precise Location is on for OX. */
  precise: boolean;
  /** Visit recording was turned on and not turned off since. */
  enabled: boolean;
  /** When iOS last delivered a completed visit (epoch milliseconds). */
  lastVisitAt: number | null;
}>;

type OxLocationModule = {
  status(): VisitStatus;
  requestWhenInUse(): Promise<VisitAuthorization>;
  requestAlways(): Promise<VisitAuthorization>;
  /** Starts visit monitoring; requires Always and Precise Location. */
  start(): void;
  /** Stops monitoring and empties the visit inbox. */
  stop(): void;
  pendingVisits(): PendingVisit[];
  removeVisits(ids: string[]): void;
  addListener(event: 'onVisit', listener: () => void): EventSubscription;
};

export default requireNativeModule<OxLocationModule>('OxLocation');
