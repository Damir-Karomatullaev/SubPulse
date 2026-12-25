import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Currency,
  CurrencyItem,
  SortField,
  Subscription,
  SubscriptionFilters,
} from '../types';
import {
  BILLING_CYCLE_SHORT,
  CATEGORIES,
  STATUS_LABELS,
  buildCurrencySymbolMap,
  formatMoney,
  formatRelativeDays,
  formatShortDate,
  getCurrencySymbol,
  getUrgencyTone,
  pluralizeSubscriptions,
  toSafeUrl,
} from '../utils/format';
import { EmptyState } from './EmptyState';
import { ServiceBadge } from './ServiceBadge';

interface SubscriptionTableProps {
  items: Subscription[];
  total: number;
  baseCurrency: Currency;
  currencies: CurrencyItem[];
  filters: SubscriptionFilters;
  loading?: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement>;
  onChangeFilters: (patch: Partial<SubscriptionFilters>) => void;
  onResetFilters: () => void;
  onAdd: () => void;
  onEdit: (subscription: Subscription) => void;
  onToggleStatus: (subscription: Subscription) => Promise<void>;
  onMarkPaid: (subscription: Subscription) => Promise<void>;
  onDelete: (subscription: Subscription) => Promise<void>;
}

const SORT_OPTIONS: Array<{ value: SortField; label: string }> = [
  { value: 'next_billing_date', label: 'По дате списания' },
  { value: 'amount_in_base', label: 'По сумме списания' },
  { value: 'monthly_equivalent', label: 'По цене в месяц' },
  { value: 'name', label: 'По названию' },
  { value: 'category', label: 'По категории' },
  { value: 'created_at', label: 'По дате добавления' },
];

export const SubscriptionTable: React.FC<SubscriptionTableProps> = ({
  items,
  total,
  baseCurrency,
  currencies,
  filters,
  loading = false,
  searchInputRef,
  onChangeFilters,
  onResetFilters,
  onAdd,
  onEdit,
  onToggleStatus,
  onMarkPaid,
  onDelete,
}) => {
  const [confirmDeleteSub, setConfirmDeleteSub] = useState<Subscription | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [markingPaidId, setMarkingPaidId] = useState<number | null>(null);
  const symbolMap = buildCurrencySymbolMap(currencies);
  const filterCurrencies =
    currencies.length > 0
      ? currencies
      : [
          { code: 'RUB', symbol: '₽', name: 'Российский рубль' },
          { code: 'USD', symbol: '$', name: 'Доллар США' },
          { code: 'EUR', symbol: '€', name: 'Евро' },
        ];

  useEffect(() => {
    if (!confirmDeleteSub) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmDeleteSub(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteSub]);

  const hasActiveFilters =
    Boolean(filters.search.trim()) ||
    filters.status !== 'all' ||
    Boolean(filters.category) ||
    Boolean(filters.currency);

  const monthlySumShown = items
    .filter((item) => item.status === 'active')
    .reduce((sum, item) => sum + item.monthly_equivalent, 0);

  const handleToggle = async (sub: Subscription) => {
    setBusyId(sub.id);
    try {
      await onToggleStatus(sub);
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkPaid = async (sub: Subscription) => {
    setMarkingPaidId(sub.id);
    try {
      await onMarkPaid(sub);
    } finally {
      setMarkingPaidId(null);
    }
  };

  const handleConfirmDelete = async (sub: Subscription) => {
    setBusyId(sub.id);
    try {
      await onDelete(sub);
      setConfirmDeleteSub(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Toolbar */}
      <div className="glass-panel rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Search */}
          <div className="relative flex-1 xl:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/35" />
            <input
              ref={searchInputRef}
              type="text"
              value={filters.search}
              onChange={(e) => onChangeFilters({ search: e.target.value })}
              placeholder="Поиск по названию, карте, заметке..."
              aria-label="Поиск подписок"
              className="glass-input w-full rounded-[11px] py-2 pl-9 pr-16 text-[13px]"
            />
            {filters.search ? (
              <button
                type="button"
                onClick={() => onChangeFilters({ search: '' })}
                aria-label="Очистить поиск"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-white/45 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <span className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-white/35 sm:inline">
                ⌘K
              </span>
            )}
          </div>

          {/* Status segmented control */}
          <div
            role="tablist"
            aria-label="Фильтр по статусу"
            className="segmented-track inline-flex w-full sm:w-auto"
          >
            {(
              [
                { value: 'all', label: 'Все' },
                { value: 'active', label: 'Активные' },
                { value: 'paused', label: 'На паузе' },
              ] as const
            ).map((opt) => {
              const active = filters.status === opt.value;
              return (
                <button
                  key={opt.value}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => onChangeFilters({ status: opt.value })}
                  className={`flex-1 whitespace-nowrap rounded-[8px] px-3.5 py-1.5 text-[12px] font-medium transition-all duration-150 sm:flex-none ${
                    active
                      ? 'bg-white/[0.14] text-white shadow-[0_1px_4px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Second row: Category + Currency + Sort */}
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={filters.category}
              onChange={(e) => onChangeFilters({ category: e.target.value })}
              aria-label="Фильтр по категории"
              className="glass-input rounded-[10px] px-3 py-1.5 text-[12.5px] pr-7"
            >
              <option value="">Все категории</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <div
              role="group"
              aria-label="Фильтр по валюте"
              className="segmented-track inline-flex flex-wrap items-center gap-0.5"
            >
              <button
                type="button"
                onClick={() => onChangeFilters({ currency: '' })}
                className={`rounded-[8px] px-2.5 py-1 text-[11.5px] font-medium transition-all ${
                  filters.currency === ''
                    ? 'bg-white/[0.14] text-white'
                    : 'text-white/50 hover:text-white/80'
                }`}
              >
                Все
              </button>
              {filterCurrencies.map((cur) => (
                <button
                  key={cur.code}
                  type="button"
                  title={`${cur.code} — ${cur.name}`}
                  onClick={() =>
                    onChangeFilters({
                      currency: filters.currency === cur.code ? '' : cur.code,
                    })
                  }
                  className={`rounded-[8px] px-2.5 py-1 text-[11.5px] font-medium transition-all ${
                    filters.currency === cur.code
                      ? 'bg-white/[0.14] text-white'
                      : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  {cur.symbol || getCurrencySymbol(cur.code, currencies)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={filters.sort_by}
              onChange={(e) =>
                onChangeFilters({ sort_by: e.target.value as SortField })
              }
              aria-label="Сортировка"
              className="glass-input rounded-[10px] px-3 py-1.5 text-[12.5px]"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                onChangeFilters({
                  sort_dir: filters.sort_dir === 'asc' ? 'desc' : 'asc',
                })
              }
              aria-label={
                filters.sort_dir === 'asc'
                  ? 'Сортировка по возрастанию'
                  : 'Сортировка по убыванию'
              }
              title={filters.sort_dir === 'asc' ? 'По возрастанию' : 'По убыванию'}
              className="glass-input flex h-[34px] w-[34px] items-center justify-center rounded-[10px] text-white/75 hover:text-white"
            >
              {filters.sort_dir === 'asc' ? (
                <ArrowUp className="h-3.5 w-3.5" />
              ) : (
                <ArrowDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Active filter chips */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
            <span className="text-[11px] font-medium text-white/40">Фильтры:</span>
            {filters.search.trim() && (
              <button
                type="button"
                onClick={() => onChangeFilters({ search: '' })}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0A84FF]/15 px-2.5 py-0.5 text-[11.5px] font-medium text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/25 hover:bg-[#0A84FF]/25"
              >
                Поиск: «{filters.search.trim()}»
                <X className="h-3 w-3" />
              </button>
            )}
            {filters.status !== 'all' && (
              <button
                type="button"
                onClick={() => onChangeFilters({ status: 'all' })}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11.5px] font-medium text-white/85 hover:bg-white/[0.14]"
              >
                Статус: {STATUS_LABELS[filters.status]}
                <X className="h-3 w-3" />
              </button>
            )}
            {filters.category && (
              <button
                type="button"
                onClick={() => onChangeFilters({ category: '' })}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#BF5AF2]/15 px-2.5 py-0.5 text-[11.5px] font-medium text-[#DA9EFF] ring-1 ring-inset ring-[#BF5AF2]/25 hover:bg-[#BF5AF2]/25"
              >
                {filters.category}
                <X className="h-3 w-3" />
              </button>
            )}
            {filters.currency && (
              <button
                type="button"
                onClick={() => onChangeFilters({ currency: '' })}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#30D158]/15 px-2.5 py-0.5 text-[11.5px] font-medium text-[#5CE17E] ring-1 ring-inset ring-[#30D158]/25 hover:bg-[#30D158]/25"
              >
                Валюта: {filters.currency}
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={onResetFilters}
              className="ml-auto text-[11.5px] font-medium text-white/55 hover:text-white"
            >
              Сбросить все
            </button>
          </div>
        )}
      </div>

      {/* Table container */}
      <div className="glass-panel overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3 text-[12px] text-white/50">
          <span className="tabular">
            Найдено: <strong className="font-semibold text-white/85">{pluralizeSubscriptions(total)}</strong>
          </span>
          <span className="tabular">
            Активные в выборке:{' '}
            <strong className="font-semibold text-white/90">
              {formatMoney(monthlySumShown, baseCurrency, undefined, symbolMap)}/мес.
            </strong>
          </span>
        </div>

        {items.length === 0 ? (
          hasActiveFilters ? (
            <EmptyState
              title="По фильтрам ничего не найдено"
              description="Попробуйте изменить поисковый запрос или сбросить активные фильтры."
              actionLabel="Сбросить фильтры"
              onAction={onResetFilters}
              secondaryLabel="Новая подписка"
              onSecondaryAction={onAdd}
            />
          ) : (
            <EmptyState
              title="Список подписок пуст"
              description="Добавьте первый сервис — SubPulse рассчитает месячный бюджет, годовой прогноз и напомнит о списаниях."
              actionLabel="Добавить подписку"
              onAction={onAdd}
            />
          )
        ) : (
          <>
          {/* Mobile card layout (< md) */}
          <div className={`divide-y divide-white/[0.06] md:hidden ${loading ? 'opacity-65' : 'opacity-100'}`}>
            {items.map((sub) => {
              const tone = getUrgencyTone(sub.days_until_billing, sub.status);
              const urgencyBadge =
                tone === 'overdue'
                  ? 'bg-[#FF453A]/15 text-[#FF453A] ring-[#FF453A]/25'
                  : tone === 'soon'
                    ? 'bg-[#FF9F0A]/15 text-[#FF9F0A] ring-[#FF9F0A]/25'
                    : tone === 'upcoming'
                      ? 'bg-[#0A84FF]/15 text-[#64D2FF] ring-[#0A84FF]/25'
                      : tone === 'paused'
                        ? 'bg-white/[0.06] text-white/45 ring-white/[0.08]'
                        : 'bg-white/[0.06] text-white/60 ring-white/[0.09]';
              const isBusy = busyId === sub.id || markingPaidId === sub.id;
              const isDueOrOverdue = sub.status === 'active' && sub.days_until_billing <= 0;
              const isManualOverdue =
                sub.status === 'active' && !sub.auto_renew && sub.days_until_billing < 0;

              return (
                <div
                  key={`mob-${sub.id}`}
                  className={`p-4 transition-opacity ${sub.status === 'paused' ? 'opacity-75' : ''}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <ServiceBadge
                        icon={sub.icon}
                        color={sub.color}
                        size="md"
                        dimmed={sub.status === 'paused'}
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onEdit(sub)}
                          className="block truncate text-left text-[14px] font-semibold text-white/95"
                        >
                          {sub.name}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-white/60">
                            {sub.category}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset ${urgencyBadge}`}
                          >
                            {sub.status === 'paused'
                              ? 'Пауза'
                              : isManualOverdue
                                ? `Просрочено ${Math.abs(sub.days_until_billing)} дн.`
                                : formatRelativeDays(sub.days_until_billing)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="tabular text-[14px] font-semibold text-white">
                        {formatMoney(sub.amount, sub.currency, undefined, symbolMap)}
                      </div>
                      <div className="text-[11px] text-white/45">
                        / {BILLING_CYCLE_SHORT[sub.billing_cycle]}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5 text-[11.5px] text-white/55">
                    <span className="tabular">
                      {formatShortDate(sub.next_billing_date)} ·{' '}
                      <strong className="font-medium text-white/75">
                        {formatMoney(sub.monthly_equivalent, baseCurrency, undefined, symbolMap)}/мес.
                      </strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {isDueOrOverdue && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMarkPaid(sub)}
                          aria-label={`Отметить оплаченной ${sub.name}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#30D158]/15 px-2.5 text-[11px] font-medium text-[#30D158] ring-1 ring-inset ring-[#30D158]/30 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Оплачено
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggle(sub)}
                        aria-label={sub.status === 'active' ? 'Пауза' : 'Возобновить'}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.05] text-white/70 ring-1 ring-inset ring-white/[0.08] disabled:opacity-50"
                      >
                        {sub.status === 'active' ? (
                          <Pause className="h-3.5 w-3.5" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onEdit(sub)}
                        aria-label={`Редактировать ${sub.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.05] text-white/70 ring-1 ring-inset ring-white/[0.08] disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteSub(sub)}
                        aria-label={`Удалить ${sub.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF453A]/10 text-[#FF6961] ring-1 ring-inset ring-[#FF453A]/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table layout (>= md) */}
          <div className={`hidden overflow-x-auto transition-opacity md:block ${loading ? 'opacity-65' : 'opacity-100'}`}>
            <table className="w-full min-w-[740px] border-collapse text-left">
              <thead>
                <tr className="border-b border-white/[0.06] bg-white/[0.015] text-[11px] font-medium uppercase tracking-wider text-white/40">
                  <th className="py-3 pl-5 pr-3">Сервис</th>
                  <th className="px-3 py-3">Стоимость</th>
                  <th className="px-3 py-3">В месяц</th>
                  <th className="px-3 py-3">Следующее списание</th>
                  <th className="px-3 py-3">Статус</th>
                  <th className="py-3 pl-3 pr-5 text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {items.map((sub) => {
                  const tone = getUrgencyTone(sub.days_until_billing, sub.status);
                  const urgencyBadge =
                    tone === 'overdue'
                      ? 'bg-[#FF453A]/15 text-[#FF453A] ring-[#FF453A]/25'
                      : tone === 'soon'
                        ? 'bg-[#FF9F0A]/15 text-[#FF9F0A] ring-[#FF9F0A]/25'
                        : tone === 'upcoming'
                          ? 'bg-[#0A84FF]/15 text-[#64D2FF] ring-[#0A84FF]/25'
                          : tone === 'paused'
                            ? 'bg-white/[0.06] text-white/45 ring-white/[0.08]'
                            : 'bg-white/[0.06] text-white/60 ring-white/[0.09]';

                  const safeUrl = toSafeUrl(sub.url);
                  const isBusy = busyId === sub.id || markingPaidId === sub.id;
                  const isMarkingPaid = markingPaidId === sub.id;
                  const isDueOrOverdue = sub.status === 'active' && sub.days_until_billing <= 0;
                  const isManualOverdue =
                    sub.status === 'active' && !sub.auto_renew && sub.days_until_billing < 0;

                  return (
                    <tr
                      key={sub.id}
                      className={`group transition-colors duration-150 hover:bg-white/[0.035] ${
                        sub.status === 'paused' ? 'opacity-75' : ''
                      }`}
                    >
                      {/* Service */}
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="flex items-center gap-3.5">
                          <ServiceBadge
                            icon={sub.icon}
                            color={sub.color}
                            size="md"
                            dimmed={sub.status === 'paused'}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onEdit(sub)}
                                className="truncate text-[13.5px] font-semibold text-white/95 transition-colors hover:text-[#64D2FF]"
                              >
                                {sub.name}
                              </button>
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Открыть сайт ${sub.name}`}
                                  className="text-white/30 transition-colors hover:text-[#0A84FF]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-white/45">
                              <span className="rounded-md bg-white/[0.055] px-1.5 py-0.5 text-[10.5px] text-white/60">
                                {sub.category}
                              </span>
                              {sub.payment_method && (
                                <span className="truncate max-w-[160px]">
                                  · {sub.payment_method}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Original Price */}
                      <td className="tabular px-3 py-3.5">
                        <div className="text-[13.5px] font-semibold text-white">
                          {formatMoney(sub.amount, sub.currency, undefined, symbolMap)}
                          <span className="ml-1 text-[11px] font-normal text-white/45">
                            / {BILLING_CYCLE_SHORT[sub.billing_cycle]}
                          </span>
                        </div>
                        {sub.currency !== baseCurrency && (
                          <div className="mt-0.5 text-[11px] text-white/45">
                            ≈ {formatMoney(sub.amount_in_base, baseCurrency, undefined, symbolMap)}
                          </div>
                        )}
                      </td>

                      {/* Monthly equivalent in base */}
                      <td className="tabular px-3 py-3.5">
                        <div className="text-[13px] font-medium text-white/90">
                          {formatMoney(sub.monthly_equivalent, baseCurrency, undefined, symbolMap)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-white/40">
                          {formatMoney(sub.yearly_equivalent, baseCurrency, undefined, symbolMap)} / год
                        </div>
                      </td>

                      {/* Next billing date */}
                      <td className="tabular px-3 py-3.5">
                        <div className="text-[13px] text-white/85">
                          {formatShortDate(sub.next_billing_date)}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset ${urgencyBadge}`}
                          >
                            {sub.status === 'paused'
                              ? 'Отложено'
                              : formatRelativeDays(sub.days_until_billing)}
                          </span>
                          {isManualOverdue && (
                            <span className="inline-flex items-center rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white/60 ring-1 ring-inset ring-white/[0.1]">
                              Вручную
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="px-3 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                            sub.status === 'active'
                              ? 'bg-[#30D158]/12 text-[#30D158] ring-1 ring-inset ring-[#30D158]/20'
                              : 'bg-white/[0.06] text-white/55 ring-1 ring-inset ring-white/[0.09]'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              sub.status === 'active' ? 'bg-[#30D158]' : 'bg-white/40'
                            }`}
                          />
                          {STATUS_LABELS[sub.status]}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="relative py-3.5 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {sub.status === 'active' &&
                            (isDueOrOverdue ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleMarkPaid(sub)}
                                aria-label={`Отметить оплаченной ${sub.name}`}
                                title="Отметить оплаченной"
                                className="mr-0.5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#30D158]/15 px-2.5 py-1.5 text-[11.5px] font-medium text-[#30D158] ring-1 ring-inset ring-[#30D158]/30 transition-colors hover:bg-[#30D158]/25 disabled:opacity-40"
                              >
                                {isMarkingPaid ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                                <span>Оплачено</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleMarkPaid(sub)}
                                aria-label={`Отметить оплаченной ${sub.name}`}
                                title="Отметить оплаченной"
                                className="rounded-lg p-2 text-white/45 transition-colors hover:bg-[#30D158]/15 hover:text-[#30D158] disabled:opacity-40"
                              >
                                {isMarkingPaid ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            ))}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggle(sub)}
                            aria-label={
                              sub.status === 'active'
                                ? `Поставить на паузу ${sub.name}`
                                : `Возобновить ${sub.name}`
                            }
                            title={
                              sub.status === 'active' ? 'Поставить на паузу' : 'Возобновить'
                            }
                            className="rounded-lg p-2 text-white/50 transition-colors hover:bg-white/[0.09] hover:text-white disabled:opacity-40"
                          >
                            {sub.status === 'active' ? (
                              <Pause className="h-3.5 w-3.5" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onEdit(sub)}
                            aria-label={`Редактировать ${sub.name}`}
                            title="Редактировать"
                            className="rounded-lg p-2 text-white/50 transition-colors hover:bg-[#0A84FF]/15 hover:text-[#64D2FF] disabled:opacity-40"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteSub(sub)}
                            aria-label={`Удалить ${sub.name}`}
                            title="Удалить"
                            className="rounded-lg p-2 text-white/50 transition-colors hover:bg-[#FF453A]/15 hover:text-[#FF453A] disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Centered delete confirmation modal via React Portal (never clipped even with 1 row) */}
      {confirmDeleteSub &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-sub-title"
          >
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-md animate-fade-in"
              onClick={() => {
                if (busyId !== confirmDeleteSub.id) setConfirmDeleteSub(null);
              }}
              aria-hidden="true"
            />
            <div className="animate-scale-in relative z-10 w-full max-w-md rounded-2xl border border-[#FF453A]/30 bg-[#161922] p-6 shadow-[0_24px_64px_rgba(0,0,0,0.82)]">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FF453A]/15 text-[#FF453A] ring-1 ring-inset ring-[#FF453A]/25">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 id="delete-sub-title" className="text-[16px] font-semibold text-white">
                    Удалить «{confirmDeleteSub.name}»?
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-white/60">
                    Подписка{' '}
                    <span className="tabular font-medium text-white/85">
                      {formatMoney(confirmDeleteSub.amount, confirmDeleteSub.currency, undefined, symbolMap)} /{' '}
                      {BILLING_CYCLE_SHORT[confirmDeleteSub.billing_cycle]}
                    </span>{' '}
                    будет удалена из базы. Это действие нельзя отменить.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={busyId === confirmDeleteSub.id}
                  onClick={() => setConfirmDeleteSub(null)}
                  className="macos-btn-secondary rounded-[10px] px-4 py-2 text-[13px] font-medium disabled:opacity-50"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={busyId === confirmDeleteSub.id}
                  onClick={() => void handleConfirmDelete(confirmDeleteSub)}
                  className="inline-flex items-center gap-2 rounded-[10px] bg-[#FF453A] px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[#ff5e54] disabled:opacity-60"
                >
                  {busyId === confirmDeleteSub.id && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  Удалить
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Subtle footer CTA */}
      {items.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onAdd}
            className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            Добавить ещё подписку
          </button>
        </div>
      )}
    </div>
  );
};
