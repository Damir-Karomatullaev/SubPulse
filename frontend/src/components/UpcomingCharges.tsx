import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronRight, Loader2 } from 'lucide-react';
import type { Currency, CurrencyItem, Subscription } from '../types';
import {
  buildCurrencySymbolMap,
  formatMoney,
  formatRelativeDays,
  formatShortDate,
  getUrgencyTone,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { ServiceBadge } from './ServiceBadge';

interface UpcomingChargesProps {
  items7d: Subscription[];
  items30d: Subscription[];
  allUpcomingItems?: Subscription[];
  baseCurrency: Currency;
  currencies?: CurrencyItem[];
  customTitle?: string;
  defaultDays?: number;
  onEdit: (subscription: Subscription) => void;
  onViewCalendar: () => void;
  onMarkPaid?: (subscription: Subscription) => Promise<void>;
}

export const UpcomingCharges: React.FC<UpcomingChargesProps> = ({
  items7d,
  items30d,
  allUpcomingItems,
  baseCurrency,
  currencies,
  customTitle,
  defaultDays = 7,
  onEdit,
  onViewCalendar,
  onMarkPaid,
}) => {
  const symbolMap = useMemo(() => buildCurrencySymbolMap(currencies), [currencies]);
  const [windowDays, setWindowDays] = useState<number>(defaultDays || 7);
  const [markingPaidId, setMarkingPaidId] = useState<number | null>(null);

  const handleMarkPaid = async (
    event: React.MouseEvent<HTMLButtonElement>,
    subscription: Subscription
  ) => {
    event.stopPropagation();
    if (!onMarkPaid) return;
    setMarkingPaidId(subscription.id);
    try {
      await onMarkPaid(subscription);
    } finally {
      setMarkingPaidId(null);
    }
  };

  useEffect(() => {
    setWindowDays(defaultDays || 7);
  }, [defaultDays]);

  const pool = useMemo(() => {
    if (allUpcomingItems && allUpcomingItems.length > 0) return allUpcomingItems;
    if (items30d.length > 0) return items30d;
    return items7d;
  }, [allUpcomingItems, items30d, items7d]);

  const dayTabs = useMemo(() => {
    const baseTabs = [7, 30];
    if (allUpcomingItems && allUpcomingItems.length > 0) {
      baseTabs.push(90);
    }
    if (!baseTabs.includes(windowDays)) {
      baseTabs.push(windowDays);
      baseTabs.sort((a, b) => a - b);
    }
    return baseTabs;
  }, [allUpcomingItems, windowDays]);

  const getItemsForHorizon = (days: number): Subscription[] => {
    if (days === 7) return items7d;
    if (days === 30) return items30d;
    return pool.filter((item) => item.days_until_billing <= days);
  };

  const items = getItemsForHorizon(windowDays);
  const total = items.reduce((sum, item) => sum + item.amount_in_base, 0);
  const overdueCount = items.filter((item) => item.days_until_billing < 0).length;
  const items30Count = getItemsForHorizon(30).length;

  return (
    <section className="glass-panel rounded-2xl p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-white">
            {customTitle || 'Предстоящие списания'}
          </h2>
          <div className="tabular mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-white/50">
            <span>
              {items.length > 0
                ? `Итого за ${windowDays} дн.: ${formatMoney(total, baseCurrency, undefined, symbolMap)}`
                : `На горизонте ${windowDays} дн. платежей нет`}
            </span>
            {overdueCount > 0 && (
              <span className="inline-flex items-center rounded-full bg-[#FF453A]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#FF453A] ring-1 ring-inset ring-[#FF453A]/30">
                просрочено: {overdueCount}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="segmented-track inline-flex items-center">
            {dayTabs.map((d) => {
              const active = windowDays === d;
              const count = getItemsForHorizon(d).length;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWindowDays(d)}
                  className={`tabular rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition-all duration-150 ${
                    active
                      ? 'bg-white/[0.14] text-white shadow-sm'
                      : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  {d} дн. ({count})
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onViewCalendar}
            className="hidden items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[12px] font-medium text-[#0A84FF] transition-colors hover:bg-[#0A84FF]/10 sm:inline-flex"
          >
            Календарь
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          compact
          icon={<CalendarDays className="h-6 w-6" />}
          title={`Нет списаний в ближайшие ${windowDays} дн.`}
          description={
            windowDays < 30 && items30Count > 0
              ? 'Переключитесь на 30 дней, чтобы увидеть следующие платежи.'
              : 'Когда приблизятся даты оплаты активных подписок, они появятся здесь.'
          }
          actionLabel={windowDays < 30 && items30Count > 0 ? 'Показать 30 дн.' : undefined}
          onAction={windowDays < 30 && items30Count > 0 ? () => setWindowDays(30) : undefined}
        />
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const tone = getUrgencyTone(item.days_until_billing, item.status);
            const pillClass =
              tone === 'overdue'
                ? 'bg-[#FF453A]/15 text-[#FF453A] ring-[#FF453A]/25'
                : tone === 'soon'
                  ? 'bg-[#FF9F0A]/15 text-[#FF9F0A] ring-[#FF9F0A]/25'
                  : tone === 'upcoming'
                    ? 'bg-[#0A84FF]/15 text-[#64D2FF] ring-[#0A84FF]/25'
                    : 'bg-white/[0.07] text-white/65 ring-white/[0.1]';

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
                className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 text-left transition-all duration-150 hover:border-white/[0.15] hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]/60"
              >
                <ServiceBadge
                  icon={item.icon}
                  color={item.color}
                  size="md"
                  className="group-hover:scale-[1.04]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13.5px] font-semibold text-white/95">
                      {item.name}
                    </p>
                    <span className="tabular shrink-0 text-[13.5px] font-semibold text-white">
                      {formatMoney(item.amount_in_base, baseCurrency, undefined, symbolMap)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`tabular inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset ${pillClass}`}
                      >
                        {formatRelativeDays(item.days_until_billing)}
                      </span>
                      {isManualOverdue && (
                        <span className="inline-flex items-center rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white/60 ring-1 ring-inset ring-white/[0.1]">
                          Вручную
                        </span>
                      )}
                    </div>
                    <span className="tabular text-[11px] text-white/45">
                      {formatShortDate(item.next_billing_date)}
                      {item.currency !== baseCurrency &&
                        ` · ${formatMoney(item.amount, item.currency, undefined, symbolMap)}`}
                    </span>
                  </div>
                  {isDueOrOverdue && onMarkPaid && (
                    <div className="mt-2.5 flex justify-end border-t border-white/[0.06] pt-2">
                      <button
                        type="button"
                        disabled={isMarkingPaid}
                        onClick={(e) => void handleMarkPaid(e, item)}
                        aria-label={`Отметить оплаченной ${item.name}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#30D158]/15 px-2.5 py-1 text-[11px] font-medium text-[#30D158] ring-1 ring-inset ring-[#30D158]/30 transition-colors hover:bg-[#30D158]/25 disabled:opacity-45"
                      >
                        {isMarkingPaid ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3 w-3" />
                        )}
                        Отметить оплаченной
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
