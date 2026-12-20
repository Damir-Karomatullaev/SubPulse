import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  Receipt,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  CurrencyItem,
  PaymentHistoryItem,
  PaymentHistoryListResponse,
} from '../types';
import {
  buildCurrencySymbolMap,
  formatFullDate,
  formatMoney,
  pluralizeCharges,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { ServiceBadge } from './ServiceBadge';

interface HistoryViewProps {
  history: PaymentHistoryListResponse | null;
  currencies: CurrencyItem[];
  selectedMonth: string;
  loading?: boolean;
  onChangeMonth: (month: string) => void;
  onDeletePayment: (paymentId: number) => Promise<void>;
  onGoToSubscriptions?: () => void;
}

interface MonthGroup {
  month: string;
  label: string;
  items: PaymentHistoryItem[];
  totalConverted: number;
}

function formatMonthLabel(monthKey: string): string {
  const parts = monthKey.split('-').map(Number);
  if (parts.length !== 2 || parts.some((n) => Number.isNaN(n))) {
    return monthKey;
  }
  const [year, month] = parts;
  const date = new Date(year, month - 1, 1);
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    month: 'long',
    year: 'numeric',
  }).format(date);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  currencies,
  selectedMonth,
  loading = false,
  onChangeMonth,
  onDeletePayment,
  onGoToSubscriptions,
}) => {
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<PaymentHistoryItem | null>(
    null
  );
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const symbolMap = useMemo(() => buildCurrencySymbolMap(currencies), [currencies]);
  const baseCurrency = history?.base_currency ?? 'RUB';
  const items = history?.items ?? [];
  const months = history?.months ?? [];

  useEffect(() => {
    if (!confirmDeleteItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && deletingId === null) {
        setConfirmDeleteItem(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteItem, deletingId]);

  const allMonthsTotalCount = useMemo(
    () => months.reduce((sum, m) => sum + m.count, 0),
    [months]
  );

  const allMonthsTotalConverted = useMemo(
    () => months.reduce((sum, m) => sum + m.total_converted, 0),
    [months]
  );

  const { autoCount, manualCount } = useMemo(() => {
    let auto = 0;
    let manual = 0;
    for (const item of items) {
      if (item.source === 'auto') auto += 1;
      else manual += 1;
    }
    return { autoCount: auto, manualCount: manual };
  }, [items]);

  const totalForBar = autoCount + manualCount;
  const autoSharePct = totalForBar > 0 ? Math.round((autoCount / totalForBar) * 100) : 0;

  const selectedMonthLabel = useMemo(() => {
    if (!selectedMonth) return 'За всё время';
    const match = months.find((m) => m.month === selectedMonth);
    return match?.label || formatMonthLabel(selectedMonth);
  }, [selectedMonth, months]);

  const groups = useMemo<MonthGroup[]>(() => {
    const labelMap = new Map<string, string>();
    for (const m of months) {
      labelMap.set(m.month, m.label || formatMonthLabel(m.month));
    }

    const grouped = new Map<string, PaymentHistoryItem[]>();
    for (const item of items) {
      const monthKey = (item.billing_date || '').slice(0, 7) || 'unknown';
      const bucket = grouped.get(monthKey);
      if (bucket) {
        bucket.push(item);
      } else {
        grouped.set(monthKey, [item]);
      }
    }

    return Array.from(grouped.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, monthItems]) => ({
        month,
        label: labelMap.get(month) ?? formatMonthLabel(month),
        items: monthItems,
        totalConverted: monthItems.reduce((sum, it) => sum + it.converted_amount, 0),
      }));
  }, [items, months]);

  const handleConfirmDelete = async (payment: PaymentHistoryItem) => {
    setDeletingId(payment.id);
    try {
      await onDeletePayment(payment.id);
      setConfirmDeleteItem(null);
    } finally {
      setDeletingId(null);
    }
  };

  const hasAnyHistory = months.length > 0 || items.length > 0;
  const totalCountPeriod = history?.total_count ?? items.length;
  const totalConvertedPeriod =
    history?.total_converted ?? items.reduce((sum, i) => sum + i.converted_amount, 0);
  const averageCharge = totalCountPeriod > 0 ? totalConvertedPeriod / totalCountPeriod : 0;

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Month selector pills */}
      <div className="glass-panel rounded-2xl p-4">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] font-medium text-white/55">
              <History className="h-3.5 w-3.5 text-[#0A84FF]" />
              <span>Период списаний</span>
            </div>
            {selectedMonth && (
              <button
                type="button"
                onClick={() => onChangeMonth('')}
                className="text-[11.5px] font-medium text-[#64D2FF] transition-colors hover:text-white"
              >
                Показать все месяцы
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Фильтр истории по месяцам"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedMonth === ''}
              onClick={() => onChangeMonth('')}
              className={`tabular inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-all duration-150 ${
                selectedMonth === ''
                  ? 'border-[#0A84FF]/45 bg-[#0A84FF]/20 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                  : 'border-white/[0.07] bg-white/[0.03] text-white/60 hover:border-white/[0.14] hover:bg-white/[0.07] hover:text-white'
              }`}
            >
              <span>Все месяцы</span>
              {allMonthsTotalCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-white/75">
                  <span className="rounded-full bg-white/[0.1] px-1.5 py-0.5 font-semibold leading-none">
                    {allMonthsTotalCount}
                  </span>
                  <span className="hidden text-white/55 sm:inline">
                    {formatMoney(allMonthsTotalConverted, baseCurrency, undefined, symbolMap)}
                  </span>
                </span>
              )}
            </button>

            {months.map((m) => {
              const active = selectedMonth === m.month;
              return (
                <button
                  key={m.month}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeMonth(m.month)}
                  className={`tabular inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-all duration-150 ${
                    active
                      ? 'border-[#0A84FF]/45 bg-[#0A84FF]/20 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'border-white/[0.07] bg-white/[0.03] text-white/60 hover:border-white/[0.14] hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  <span>{m.label || formatMonthLabel(m.month)}</span>
                  <span className="inline-flex items-center gap-1.5 text-[11px]">
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-semibold leading-none ${
                        active ? 'bg-[#0A84FF]/30 text-[#9ED2FF]' : 'bg-white/[0.09] text-white/65'
                      }`}
                    >
                      {m.count}
                    </span>
                    <span className="hidden text-white/55 sm:inline">
                      {formatMoney(m.total_converted, baseCurrency, undefined, symbolMap)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Summary KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="glass-panel flex flex-col justify-between rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-white/55">Списаний за период</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#0A84FF] ring-1 ring-inset ring-[#0A84FF]/25">
              <Receipt className="h-4 w-4" />
            </div>
          </div>
          <div className="tabular mt-3 text-[26px] font-semibold tracking-tight text-white">
            {totalCountPeriod}
          </div>
          <p className="mt-2 text-[11.5px] text-white/45">{selectedMonthLabel}</p>
        </div>

        <div className="glass-panel flex flex-col justify-between rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-white/55">Сумма списаний</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#BF5AF2]/15 text-[#BF5AF2] ring-1 ring-inset ring-[#BF5AF2]/25">
              <Wallet className="h-4 w-4" />
            </div>
          </div>
          <div className="tabular mt-3 text-[26px] font-semibold tracking-tight text-white">
            {formatMoney(totalConvertedPeriod, baseCurrency, undefined, symbolMap)}
          </div>
          <p className="tabular mt-2 text-[11.5px] text-white/45">
            {totalCountPeriod > 0
              ? `В среднем: ${formatMoney(averageCharge, baseCurrency, undefined, symbolMap)} за платёж`
              : `В базовой валюте (${baseCurrency})`}
          </p>
        </div>

        <div className="glass-panel flex flex-col justify-between rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-white/55">Авто / Вручную</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#30D158]/15 text-[#30D158] ring-1 ring-inset ring-[#30D158]/25">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="tabular mt-3 flex items-baseline gap-2 text-[26px] font-semibold tracking-tight text-white">
            <span className="text-[#64D2FF]">{autoCount}</span>
            <span className="text-[18px] font-normal text-white/30">/</span>
            <span className="text-[#30D158]">{manualCount}</span>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              {totalForBar > 0 && (
                <>
                  <div
                    className="h-full bg-[#0A84FF] transition-all duration-500 ease-out"
                    style={{ width: `${autoSharePct}%` }}
                  />
                  <div
                    className="h-full bg-[#30D158] transition-all duration-500 ease-out"
                    style={{ width: `${100 - autoSharePct}%` }}
                  />
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-white/50">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-[#0A84FF]" />
                Авто: {autoCount}
              </span>
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-[#30D158]" />
                Вручную: {manualCount}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Grouped payment list */}
      {items.length === 0 ? (
        <div className="glass-panel rounded-2xl">
          {selectedMonth && hasAnyHistory ? (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title={`В периоде «${selectedMonthLabel}» списаний нет`}
              description="Выберите другой месяц или перейдите ко всем записям истории."
              actionLabel="Показать все месяцы"
              onAction={() => onChangeMonth('')}
            />
          ) : (
            <EmptyState
              icon={<History className="h-6 w-6" />}
              title="История платежей пока пуста"
              description="Здесь автоматически фиксируются продления подписок с автопродлением, а также платежи, отмеченные вручную кнопкой «Отметить оплаченной»."
              actionLabel={onGoToSubscriptions ? 'Перейти к подпискам' : undefined}
              onAction={onGoToSubscriptions}
            />
          )}
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
          {groups.map((group) => (
            <section key={group.month} className="glass-panel overflow-hidden rounded-2xl">
              <div className="flex flex-col gap-1 border-b border-white/[0.07] bg-white/[0.02] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[#0A84FF]"
                    style={{ boxShadow: '0 0 10px rgba(10, 132, 255, 0.55)' }}
                  />
                  <h3 className="text-[14px] font-semibold text-white">{group.label}</h3>
                </div>

                <div className="tabular flex items-center gap-3 text-[12.5px]">
                  <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/60">
                    {pluralizeCharges(group.items.length)}
                  </span>
                  <span className="font-semibold text-white">
                    {formatMoney(group.totalConverted, baseCurrency, undefined, symbolMap)}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-white/[0.05]">
                {group.items.map((item) => {
                  const isDeleted = item.subscription_id === null;
                  const isAuto = item.source === 'auto';
                  const hasCurrencyConversion =
                    item.currency.toUpperCase() !== item.base_currency.toUpperCase();

                  return (
                    <div
                      key={item.id}
                      className="group flex flex-col gap-3 px-5 py-3.5 transition-colors duration-150 hover:bg-white/[0.035] sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3.5">
                        <ServiceBadge
                          icon={item.icon}
                          color={item.color}
                          size="md"
                          dimmed={isDeleted}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`truncate text-[13.5px] font-semibold ${
                                isDeleted ? 'text-white/65' : 'text-white/95'
                              }`}
                            >
                              {item.subscription_name}
                            </span>
                            {isDeleted && (
                              <span className="inline-flex items-center rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-white/50 ring-1 ring-inset ring-white/[0.1]">
                                удалена
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset ${
                                isAuto
                                  ? 'bg-[#0A84FF]/15 text-[#64D2FF] ring-[#0A84FF]/25'
                                  : 'bg-[#30D158]/15 text-[#30D158] ring-[#30D158]/25'
                              }`}
                            >
                              {isAuto ? (
                                <Sparkles className="h-2.5 w-2.5" />
                              ) : (
                                <CheckCircle2 className="h-2.5 w-2.5" />
                              )}
                              {isAuto ? 'Авто' : 'Вручную'}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-white/45">
                            <span className="rounded-md bg-white/[0.055] px-1.5 py-0.5 text-[10.5px] text-white/60">
                              {item.category}
                            </span>
                            <span className="tabular">· {formatFullDate(item.billing_date)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-4 pl-[54px] sm:justify-end sm:pl-0">
                        <div className="tabular text-left sm:text-right">
                          <div className="text-[13.5px] font-semibold text-white">
                            {formatMoney(
                              item.converted_amount,
                              item.base_currency,
                              undefined,
                              symbolMap
                            )}
                          </div>
                          {hasCurrencyConversion && (
                            <div className="mt-0.5 text-[11px] text-white/45">
                              {formatMoney(item.amount, item.currency, undefined, symbolMap)}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => setConfirmDeleteItem(item)}
                          aria-label={`Удалить запись о платеже ${item.subscription_name}`}
                          title="Удалить запись"
                          className="rounded-lg p-2 text-white/40 transition-colors hover:bg-[#FF453A]/15 hover:text-[#FF453A] disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Centered delete confirmation modal via React Portal */}
      {confirmDeleteItem &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-payment-title"
          >
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-md animate-fade-in"
              onClick={() => {
                if (deletingId === null) setConfirmDeleteItem(null);
              }}
              aria-hidden="true"
            />
            <div className="animate-scale-in relative z-10 w-full max-w-md rounded-2xl border border-[#FF453A]/30 bg-[#161922] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FF453A]/15 text-[#FF453A] ring-1 ring-inset ring-[#FF453A]/25">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 id="delete-payment-title" className="text-[16px] font-semibold text-white">
                    Удалить запись об оплате?
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-white/60">
                    Платёж{' '}
                    <span className="font-medium text-white/90">
                      «{confirmDeleteItem.subscription_name}»
                    </span>{' '}
                    на сумму{' '}
                    <span className="tabular font-medium text-white/85">
                      {formatMoney(
                        confirmDeleteItem.converted_amount,
                        confirmDeleteItem.base_currency,
                        undefined,
                        symbolMap
                      )}
                    </span>{' '}
                    за {formatFullDate(confirmDeleteItem.billing_date)} будет удалён из истории.
                    Сама подписка не изменится.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={deletingId === confirmDeleteItem.id}
                  onClick={() => setConfirmDeleteItem(null)}
                  className="macos-btn-secondary rounded-[10px] px-4 py-2 text-[13px] font-medium disabled:opacity-50"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={deletingId === confirmDeleteItem.id}
                  onClick={() => void handleConfirmDelete(confirmDeleteItem)}
                  className="inline-flex items-center gap-2 rounded-[10px] bg-[#FF453A] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#ff5e54] disabled:opacity-60"
                >
                  {deletingId === confirmDeleteItem.id && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  Удалить
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
