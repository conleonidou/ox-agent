import { requireNativeModule, type EventSubscription } from 'expo';

export type NotificationAuthorization = 'notDetermined' | 'denied' | 'authorized' | 'provisional' | 'ephemeral';

/** Queued work: a reply typed into a notification, a tap that opens the app, or the daily background refresh. */
export type NotificationResponse =
  | { action: 'reply'; memory: string; text: string }
  | { action: 'open'; memory: string }
  | { action: 'refresh' };

type OxNotificationsModule = {
  /** When agent notifications were turned on (epoch milliseconds), or null while off. */
  enabledSince(): number | null;
  setEnabledSince(millis: number | null): void;
  authorizationStatus(): Promise<NotificationAuthorization>;
  requestAuthorization(): Promise<boolean>;
  /** Posts a local notification; rejects without permission. */
  post(id: string, title: string, body: string, memory: string): Promise<void>;
  /** Work queued since the last call, oldest first. */
  takeResponses(): NotificationResponse[];
  /** Tells iOS the taken work was handled. */
  finishResponses(): void;
  /** Removes every delivered and pending agent notification. */
  removeAll(): void;
  addListener(event: 'onResponse', listener: () => void): EventSubscription;
};

export default requireNativeModule<OxNotificationsModule>('OxNotifications');
