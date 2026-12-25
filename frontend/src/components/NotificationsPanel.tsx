import React, { useState } from 'react';
import { Bell, CheckCircle2 } from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isAndroidNative,
  rescheduleBillingNotifications,
  type NotificationSettings,
} from '../data/notifications';
import type { Subscription, ToastItem } from '../types';

export const NOTIF_PREFS_STORAGE_KEY = 'subpulse_notif_prefs';

export function loadNotificationPrefs(): NotificationSettings {
  try {
    const raw = localStorage.getItem(NOTIF_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<NotificationSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      daysBefore: typeof parsed.daysBefore === 'number' ? parsed.daysBefore : 1,
      hour: typeof parsed.hour === 'number' ? parsed.hour : 10,
      minute: typeof parsed.minute === 'number' ? parsed.minute : 0,
    };
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS;
  }
}

interface NotificationsPanelProps {
  subscriptions?: Subscription[];
  onNotify: (type: ToastItem['type'], title: string, description?: string) => void;
}

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  subscriptions = [],
  onNotify,
}) => {
  const [prefs, setPrefs] = useState<NotificationSettings>(() => loadNotificationPrefs());
  const [saving, setSaving] = useState(false);
  const android = isAndroidNative();

  const persistAndApply = async (next: NotificationSettings) => {
    setPrefs(next);
    try {
      localStorage.setItem(NOTIF_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    if (!android) {
      onNotify('info', 'Настройки напоминаний сохранены', 'Локальные уведомления активируются в Android-приложении.');
      return;
    }
    setSaving(true);
    try {
      const scheduled = await rescheduleBillingNotifications(subscriptions, next);
      onNotify(
        'success',
        next.enabled ? 'Уведомления обновлены' : 'Уведомления выключены',
        next.enabled ? `Запланировано напоминаний: ${scheduled}` : undefined
      );
    } catch (err) {
      onNotify(
        'error',
        'Не удалось запланировать уведомления',
        err instanceof Error ? err.message : 'Проверьте разрешение на уведомления.'
      );
    } finally {
      setSaving(false);
    }
  };

  const timeValue = `${String(prefs.hour).padStart(2, '0')}:${String(prefs.minute).padStart(2, '0')}`;

  return (
    <section className="glass-panel rounded-2xl p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#BF5AF2]/15 text-[#DA8FFF] ring-1 ring-inset ring-[#BF5AF2]/25">
            <Bell className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[14.5px] font-semibold text-white">Локальные уведомления</h3>
            <p className="mt-0.5 text-[12px] leading-relaxed text-white/50">
              {android
                ? 'Напоминания о предстоящих списаниях работают офлайн на устройстве.'
                : 'Параметры сохраняются и синхронно применяются в Android-версии SubPulse.'}
            </p>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5 self-start sm:self-center">
          <span className="text-[12.5px] text-white/75">{prefs.enabled ? 'Включены' : 'Выключены'}</span>
          <input
            type="checkbox"
            checked={prefs.enabled}
            onChange={(e) => void persistAndApply({ ...prefs, enabled: e.target.checked })}
            className="h-4 w-4 rounded accent-[#0A84FF]"
          />
        </label>
      </div>

      {prefs.enabled && (
        <div className="mt-4 grid gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-white/60">
              За сколько дней напоминать
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { val: 0, label: 'В день' },
                { val: 1, label: 'За 1 день' },
                { val: 3, label: 'За 3 дня' },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  disabled={saving}
                  onClick={() => void persistAndApply({ ...prefs, daysBefore: opt.val })}
                  className={`rounded-[9px] px-2.5 py-2 text-[12px] font-medium transition-colors ${
                    prefs.daysBefore === opt.val
                      ? 'bg-[#0A84FF] text-white'
                      : 'border border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/[0.08]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="notif-time-input"
              className="mb-1.5 block text-[11.5px] font-medium text-white/60"
            >
              Время напоминания
            </label>
            <div className="flex items-center gap-2">
              <input
                id="notif-time-input"
                type="time"
                value={timeValue}
                onChange={(e) => {
                  const [hh, mm] = e.target.value.split(':').map(Number);
                  if (Number.isFinite(hh) && Number.isFinite(mm)) {
                    void persistAndApply({ ...prefs, hour: hh, minute: mm });
                  }
                }}
                className="macos-input w-full rounded-[9px] px-3 py-1.5 text-[13px]"
              />
              {android && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-[#30D158]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  OK
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
