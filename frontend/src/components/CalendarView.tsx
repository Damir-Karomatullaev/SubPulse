import React, { useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Loader2, PauseCircle, Plus } from 'lucide-react';
import type { Currency, CurrencyItem, Subscription } from '../types';
import {
  BILLING_CYCLE_LABELS,
  buildCurrencySymbolMap,
  formatFullDate,
  formatMoney,
  formatRelativeDays,
  getUrgencyTone,
  pluralizeCharges,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { ServiceBadge } from './ServiceBadge';

interface CalendarViewProps {
  subscriptions: Subscription[];
  baseCurrency: Currency;
  currencies?: CurrencyItem[];
  onEdit: (subscription: Subscription) => void;
  onAdd: () => void;
  onMarkPaid: (subscription: Subscription) => Promise<void>;
}

interface HorizonGroup {
  id: string;
  title: string;
  subtitle: string;
  accent: string;
  items: Subscription[];
  total: number;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  subscriptions,
  baseCurrency,
  currencies,
  onEdit,
  onAdd,
  onMarkPaid,
}) => {
  const [showPaused, setShowPaused] = useState(false);
  const [markingPaidId, setMarkingPaidId] = useState<number | null>(null);
  const symbolMap = buildCurrencySymbolMap(currencies);

  const handleMarkPaid = async (
    event: React.MouseEvent<HTMLButtonElement>,
    subscription: Subscription
  ) => {
    event.stopPropagation();
    setMarkingPaidId(subscription.id);
    try {
      await onMarkPaid(subscription);
    } finally {
      setMarkingPaidId(null);
    }
  };

  const groups = useMemo<HorizonGroup[]>(() => {
    const active = subscriptions
      .filter((s) => s.status === 'active')
      .sort((a, b) => a.days_until_billing - b.days_until_billing);

    const overdueOr7 = active.filter((s) => s.days_until_billing <= 7);
    const days8to14 = active.filter(
      (s) => s.days_until_billing >= 8 && s.days_until_billing <= 14
    );
    const days15to30 = active.filter(
      (s) => s.days_until_billing >= 15 && s.days_until_billing <= 30
    );
    const later = active.filter((s) => s.days_until_billing > 30);

    const buildGroup = (
      id: string,
      title: string,
      subtitle: string,
      accent: string,
      items: Subscription[]
    ): HorizonGroup => ({
      id,
      title,
      subtitle,
      accent,
      items,
      total: items.reduce((sum, item) => sum + item.amount_in_base, 0),
    });

    const result = [
      buildGroup(
        'next7',
        'Ближайшие 7 дней',
        'Включая просроченные и сегодняшние списания',
        '#FF9F0A',
        overdueOr7
      ),
      buildGroup(
        '8to14',
        '8–14 дней',
        'Списания на следующей неделе',
        '#0A84FF',
        days8to14
      ),
      buildGroup(
        '15to30',
        '15–30 дней',
        'Платежи до конца ближайшего месяца',
        '#64D2FF',
        days15to30
      ),
      buildGroup(
        'later',
        'Позже',
        'Списания дальше чем через 30 дней',
        '#BF5AF2',
        later
      ),
    ];

    if (showPaused) {
      const paused = subscriptions
        .filter((s) => s.status === 'paused')
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      if (paused.length > 0) {
        result.push(
          buildGroup(
            'paused',
            'На паузе',
            'Приостановленные подписки не списываются',
            '#8E8E93',
            paused
          )
        );
      }
    }

    return result;
  }, [subscriptions, showPaused]);

  const pausedCount = subscriptions.filter((s) => s.status === 'paused').length;
  const activeCount = subscriptions.filter((s) => s.status === 'active').length;

  if (subscriptions.length === 0) {
    return (
      <div className="glass-panel rounded-2xl">
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="Календарь платежей пуст"
          description="Добавьте первую подписку, чтобы видеть расписание списаний по горизонтам."
          actionLabel="Добавить подписку"
          onAction={onAdd}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header summary strip */}
      <div className="glass-panel flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-[13px] text-white/80">
            <CalendarDays className="h-4 w-4 text-[#0A84FF]" />
            <span>
              Активных в расписании:{' '}
              <strong className="tabular text-white">{activeCount}</strong>
            </span>
          </div>
          {pausedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowPaused((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                showPaused
                  ? 'bg-white/[0.14] text-white'
                  : 'bg-white/[0.06] text-white/55 hover:bg-white/[0.1] hover:text-white/85'
              }`}
            >
              <PauseCircle className="h-3.5 w-3.5" />
              {showPaused ? 'Скрыть паузы' : `Показать паузы (${pausedCount})`}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onAdd}
          className="macos-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          Добавить дату
        </button>
      </div>

      {/* Horizon groups */}
      <div className="space-y-4">
        {groups.map((group) => {
          const overdueCount =
            group.id === 'next7'
              ? group.items.filter((i) => i.days_until_billing < 0).length
              : 0;

          return (
          <section key={group.id} className="glass-panel overflow-hidden rounded-2xl">
            <div className="flex flex-col gap-1 border-b border-white/[0.07] bg-white/[0.02] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{
                    backgroundColor: group.accent,
                    boxShadow: `0 0 10px ${group.accent}77`,
                  }}
                />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14px] font-semibold text-white">{group.title}</h3>
                    {overdueCount > 0 && (
                      <span className="tabular inline-flex items-center rounded-full bg-[#FF453A]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#FF453A] ring-1 ring-inset ring-[#FF453A]/30">
                        просрочено: {overdueCount}
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-white/45">{group.subtitle}</p>
                </div>
              </div>

              <div className="tabular flex items-center gap-3 text-[12.5px]">
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/60">
                  {group.items.length > 0 ? pluralizeCharges(group.items.length) : 'Пусто'}
                </span>
                {group.items.length > 0 && (
                  <span className="font-semibold text-white">
                    {formatMoney(group.total, baseCurrency, undefined, symbolMap)}
                  </span>
                )}
              </div>
            </div>

            {group.items.length === 0 ? (
              <div className="px-5 py-5 text-[12.5px] text-white/40">
                В этом периоде списаний нет.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {group.items.map((item) => {
                  const tone = getUrgencyTone(item.days_until_billing, item.status);
                  const badgeTone =
                    tone === 'overdue'
                      ? 'bg-[#FF453A]/15 text-[#FF453A]'
                      : tone === 'soon'
                        ? 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
                        : tone === 'upcoming'
                          ? 'bg-[#0A84FF]/15 text-[#64D2FF]'
                          : tone === 'paused'
                            ? 'bg-white/[0.08] text-white/50'
                            : 'bg-white/[0.06] text-white/65';

                  const isDueOrOverdue = item.status === 'active' && item.days_until_billing <= 0;
                  const isManualOverdue =
                    item.status === 'active' && !item.auto_renew && item.days_until_billing < 0;
                  const isMarkingPaid = markingPaidId === item.id;

                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onEdit(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onEdit(item);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-3.5 px-5 py-3.5 text-left transition-colors hover:bg-white/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0A84FF]/60"
                    >
                      <ServiceBadge
                        icon={item.icon}
                        color={item.color}
                        size="sm"
                        dimmed={item.status === 'paused'}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-white/95">
                            {item.name}
                          </span>
                          <span className="rounded-md bg-white/[0.055] px-1.5 py-0.5 text-[10.5px] text-white/55">
                            {item.category}
                          </span>
                          {item.payment_method && (
                            <span className="hidden text-[11px] text-white/40 md:inline">
                              · {item.payment_method}
                            </span>
                          )}
                        </div>
                        <p className="tabular mt-0.5 text-[12px] text-white/45">
                          {formatFullDate(item.next_billing_date)} ·{' '}
                          {BILLING_CYCLE_LABELS[item.billing_cycle]}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span
                            className={`tabular rounded-full px-2.5 py-0.5 text-[11px] font-medium ${badgeTone}`}
                          >
                            {item.status === 'paused'
                              ? 'На паузе'
                              : formatRelativeDays(item.days_until_billing)}
                          </span>
                          {isManualOverdue && (
                            <span className="inline-flex items-center rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white/60 ring-1 ring-inset ring-white/[0.1]">
                              Вручную
                            </span>
                          )}
                        </div>

                        {isDueOrOverdue && (
                          <button
                            type="button"
                            disabled={isMarkingPaid}
                            onClick={(e) => void handleMarkPaid(e, item)}
                            aria-label={`Отметить оплаченной ${item.name}`}
                            title="Отметить оплаченной"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#30D158]/15 px-2.5 py-1 text-[11px] font-medium text-[#30D158] ring-1 ring-inset ring-[#30D158]/30 transition-colors hover:bg-[#30D158]/25 disabled:opacity-45"
                          >
                            {isMarkingPaid ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3" />
                            )}
                            <span>Отметить оплаченной</span>
                          </button>
                        )}

                        <div className="tabular min-w-[76px] text-right">
                          <div className="text-[13.5px] font-semibold text-white">
                            {formatMoney(item.amount_in_base, baseCurrency, undefined, symbolMap)}
                          </div>
                          {item.currency !== baseCurrency && (
                            <div className="text-[11px] text-white/45">
                              {formatMoney(item.amount, item.currency, undefined, symbolMap)}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          );
        })}
      </div>
    </div>
  );
};
