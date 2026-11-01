import OxNotifications from '../../modules/ox-notifications';
import type { MessagePoster } from '@/core/agent';

export { default as OxNotifications, type NotificationAuthorization, type NotificationResponse } from '../../modules/ox-notifications';

export type Memory = 'personal' | 'sample';

/**
 * Posts each agent message as its own local notification, grouped per memory. iOS shows one message
 * per notification, so the thread the core passes for context is not rendered (Android rendered it
 * as a MessagingStyle conversation).
 */
export function notificationPoster(memory: Memory): MessagePoster {
  const title = memory === 'sample' ? 'OX Agent (sample)' : 'OX Agent';
  return { post: (_thread, newest) => OxNotifications.post(newest.id, title, newest.text, memory) };
}
