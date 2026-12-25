import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { Subscription } from '../types';

export interface NotificationSettings {
  enabled: boolean;
  daysBefore: number;
  hour: number;
  minute: number;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  daysBefore: 1,
  hour: 10,
  minute: 0,
};

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Reschedules upcoming charge reminders on Android.
 * Safe no-op on macOS / web browsers.
 */
export async function rescheduleBillingNotifications(
  subscriptions: Subscription[],
  prefs: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS
): Promise<number> {
  if (!isAndroidNative()) return 0;

  const perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') return 0;

  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length > 0) {
    await LocalNotifications.cancel({
      notifications: pending.notifications.map((n) => ({ id: n.id })),
    });
  }

  if (!prefs.enabled) return 0;

  const now = Date.now();
  const notifications = subscriptions
    .filter((sub) => sub.status === 'active')
    .flatMap((sub) => {
      const [y, m, d] = sub.next_billing_date.split('-').map(Number);
      if (!y || !m || !d) return [];

      const triggerDate = new Date(y, m - 1, d - prefs.daysBefore, prefs.hour, prefs.minute, 0);
      if (triggerDate.getTime() <= now) {
        return [];
      }

      const whenLabel =
        prefs.daysBefore === 0
          ? 'сегодня'
          : prefs.daysBefore === 1
            ? 'завтра'
            : `через ${prefs.daysBefore} дн.`;

      return [
        {
          id: sub.id * 10 + 1,
          title: `Списание ${whenLabel}: ${sub.name}`,
          body: `${sub.amount} ${sub.currency}${sub.auto_renew ? ' (автопродление)' : ' — не забудьте оплатить вручную'}`,
          schedule: { at: triggerDate },
          extra: { subscriptionId: sub.id },
        },
      ];
    });

  if (notifications.length > 0) {
    await LocalNotifications.schedule({ notifications });
  }
  return notifications.length;
}
