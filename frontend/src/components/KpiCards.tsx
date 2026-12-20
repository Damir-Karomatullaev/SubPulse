import React from 'react';
import { CalendarClock, Flame, TrendingUp, Wallet } from 'lucide-react';
import type { CurrencyItem, DashboardSummary } from '../types';
import {
  buildCurrencySymbolMap,
  formatCompactMoney,
  formatMoney,
  formatRelativeDays,
  getCategoryColor,
  pluralizeSubscriptions,
} from '../utils/format';

function kpiAmountClass(formatted: string): string {
  if (formatted.length >= 14) return 'text-[18px]';
  if (formatted.length >= 11) return 'text-[21px]';
  return 'text-[26px]';
}
import { ServiceBadge } from './ServiceBadge';

interface BaseKpiWidgetProps {
  summary: DashboardSummary;
  currencies?: CurrencyItem[];
  customTitle?: string;
}

export const MonthlyKpiWidget: React.FC<BaseKpiWidgetProps> = ({
  summary,
  currencies,
  customTitle,
}) => {
  const { base_currency, monthly_total, monthly_budget, budget_usage_pct } = summary;
  const symbolMap = buildCurrencySymbolMap(currencies);
  const clampedPct = Math.max(0, Math.min(100, budget_usage_pct));
  const budgetTone =
    budget_usage_pct >= 100
      ? { color: '#FF453A', label: 'Превышение' }
      : budget_usage_pct >= 80
        ? { color: '#FF9F0A', label: 'Близко к лимиту' }
        : { color: '#30D158', label: 'В рамках бюджета' };
  const remaining = monthly_budget - monthly_total;

  return (
    <div className="glass-panel-interactive flex h-full flex-col justify-between rounded-2xl p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-white/55">
            {customTitle || 'Сумма в месяц'}
          </span>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#0A84FF] ring-1 ring-inset ring-[#0A84FF]/25">
            <Wallet className="h-4 w-4" />
          </div>
        </div>
        {(() => {
          const full = formatMoney(monthly_total, base_currency, undefined, symbolMap);
          const shown = full.length > 14 ? formatCompactMoney(monthly_total, base_currency, symbolMap, 1_000_000) : full;
          return (
            <div
              className={`tabular mt-3 truncate font-semibold tracking-tight text-white ${kpiAmountClass(shown)}`}
              title={full}
            >
              {shown}
            </div>
          );
        })()}
      </div>

      <div>
        <div className="mt-3 flex items-center justify-between text-[11px]">
          <span className="font-medium" style={{ color: budgetTone.color }}>
            {budgetTone.label}
          </span>
          <span className="tabular font-semibold text-white/75">
            {Math.round(budget_usage_pct)}%
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className="h-full rounded-full transition-all duration-500 ease-out"
            style={{
              width: `${clampedPct}%`,
              backgroundColor: budgetTone.color,
              boxShadow: `0 0 12px ${budgetTone.color}55`,
            }}
          />
        </div>
        <p className="tabular mt-2 text-[11px] text-white/45">
          {remaining >= 0
            ? `Остаток: ${formatMoney(remaining, base_currency, undefined, symbolMap)}`
            : `Сверх лимита: ${formatMoney(Math.abs(remaining), base_currency, undefined, symbolMap)}`}
        </p>
      </div>
    </div>
  );
};

export const YearlyKpiWidget: React.FC<BaseKpiWidgetProps> = ({
  summary,
  currencies,
  customTitle,
}) => {
  const { base_currency, yearly_total, active_count, paused_count } = summary;
  const symbolMap = buildCurrencySymbolMap(currencies);

  return (
    <div className="glass-panel-interactive flex h-full flex-col justify-between rounded-2xl p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-white/55">
            {customTitle || 'Сумма в год'}
          </span>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#BF5AF2]/15 text-[#BF5AF2] ring-1 ring-inset ring-[#BF5AF2]/25">
            <TrendingUp className="h-4 w-4" />
          </div>
        </div>
        {(() => {
          const full = formatMoney(yearly_total, base_currency, undefined, symbolMap);
          const shown = full.length > 14 ? formatCompactMoney(yearly_total, base_currency, symbolMap, 1_000_000) : full;
          return (
            <div
              className={`tabular mt-3 truncate font-semibold tracking-tight text-white ${kpiAmountClass(shown)}`}
              title={full}
            >
              {shown}
            </div>
          );
        })()}
      </div>

      <div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#30D158]/12 px-2.5 py-1 text-[11px] font-medium text-[#30D158] ring-1 ring-inset ring-[#30D158]/20">
            <span className="h-1.5 w-1.5 rounded-full bg-[#30D158]" />
            <span className="tabular">{active_count} актив.</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/60 ring-1 ring-inset ring-white/[0.08]">
            <span className="h-1.5 w-1.5 rounded-full bg-white/40" />
            <span className="tabular">{paused_count} на паузе</span>
          </span>
        </div>
        <p className="tabular mt-2.5 text-[11px] text-white/45">
          Прогноз при текущих подписках
        </p>
      </div>
    </div>
  );
};

interface UpcomingKpiWidgetProps extends BaseKpiWidgetProps {
  days?: number;
  onOpenUpcoming?: () => void;
}

export const UpcomingKpiWidget: React.FC<UpcomingKpiWidgetProps> = ({
  summary,
  currencies,
  customTitle,
  days = 7,
  onOpenUpcoming,
}) => {
  const { base_currency, upcoming_7d_items, upcoming_30d_items, upcoming_90d_items } = summary;
  const symbolMap = buildCurrencySymbolMap(currencies);
  const horizonDays = days > 0 ? days : 7;

  const pool =
    upcoming_90d_items && upcoming_90d_items.length > 0
      ? upcoming_90d_items
      : upcoming_30d_items.length > 0
        ? upcoming_30d_items
        : upcoming_7d_items;

  const filteredItems =
    horizonDays === 7
      ? upcoming_7d_items
      : pool.filter((item) => item.days_until_billing <= horizonDays);

  const totalAmount =
    horizonDays === 7
      ? summary.upcoming_7d_total
      : filteredItems.reduce((sum, item) => sum + item.amount_in_base, 0);

  const count = horizonDays === 7 ? summary.upcoming_7d_count : filteredItems.length;
  const overdueCount = filteredItems.filter((item) => item.days_until_billing < 0).length;
  const nextItem = filteredItems[0] ?? null;

  return (
    <button
      type="button"
      onClick={onOpenUpcoming}
      className="glass-panel-interactive flex h-full w-full flex-col justify-between rounded-2xl p-5 text-left"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-white/55">
            {customTitle || `Ближайшие ${horizonDays} дн.`}
          </span>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF9F0A]/15 text-[#FF9F0A] ring-1 ring-inset ring-[#FF9F0A]/25">
            <CalendarClock className="h-4 w-4" />
          </div>
        </div>
        {(() => {
          const full = formatMoney(totalAmount, base_currency, undefined, symbolMap);
          const shown = full.length > 14 ? formatCompactMoney(totalAmount, base_currency, symbolMap, 1_000_000) : full;
          return (
            <div
              className={`tabular mt-3 truncate font-semibold tracking-tight text-white ${kpiAmountClass(shown)}`}
              title={full}
            >
              {shown}
            </div>
          );
        })()}
      </div>

      <div>
        {nextItem ? (
          <div className="mt-3.5 flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.035] px-2.5 py-1.5">
            <ServiceBadge icon={nextItem.icon} color={nextItem.color} size="xs" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-medium text-white/90">{nextItem.name}</p>
              <p
                className={`tabular text-[11px] ${
                  nextItem.days_until_billing < 0 ? 'text-[#FF453A]' : 'text-[#FF9F0A]'
                }`}
              >
                {formatRelativeDays(nextItem.days_until_billing)}
              </p>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-[12px] text-white/50">
            Списаний за {horizonDays} дн. нет
          </p>
        )}
        <div className="tabular mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-white/45">
          <span>{count > 0 ? pluralizeSubscriptions(count) : 'Всё спокойно'}</span>
          {overdueCount > 0 && (
            <span className="inline-flex items-center rounded-full bg-[#FF453A]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#FF453A] ring-1 ring-inset ring-[#FF453A]/30">
              просрочено: {overdueCount}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};

interface TopCategoryKpiWidgetProps extends BaseKpiWidgetProps {
  onSelectCategory?: (category: string) => void;
}

export const TopCategoryKpiWidget: React.FC<TopCategoryKpiWidgetProps> = ({
  summary,
  currencies,
  customTitle,
  onSelectCategory,
}) => {
  const { base_currency, top_category } = summary;
  const symbolMap = buildCurrencySymbolMap(currencies);

  return (
    <button
      type="button"
      disabled={!top_category}
      onClick={() => {
        if (top_category && onSelectCategory) {
          onSelectCategory(top_category.category);
        }
      }}
      className="glass-panel-interactive flex h-full w-full flex-col justify-between rounded-2xl p-5 text-left disabled:cursor-default"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12px] font-medium text-white/55">
            {customTitle || 'Топ категория'}
          </span>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#64D2FF]/15 text-[#64D2FF] ring-1 ring-inset ring-[#64D2FF]/25">
            <Flame className="h-4 w-4" />
          </div>
        </div>
        {top_category ? (
          <div className="mt-3 flex items-center gap-2.5">
            <span
              className="h-3 w-3 shrink-0 rounded-full shadow-sm"
              style={{
                backgroundColor: getCategoryColor(top_category.category, top_category.color),
                boxShadow: `0 0 12px ${getCategoryColor(
                  top_category.category,
                  top_category.color
                )}88`,
              }}
            />
            <span className="truncate text-[21px] font-semibold tracking-tight text-white">
              {top_category.category}
            </span>
          </div>
        ) : (
          <p className="mt-4 text-[20px] font-semibold text-white/40">—</p>
        )}
      </div>

      {top_category ? (
        <div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="tabular text-[15px] font-semibold text-white/90">
              {formatMoney(top_category.monthly_amount, base_currency, undefined, symbolMap)}
              <span className="ml-1 text-[11px] font-normal text-white/45">/мес.</span>
            </span>
            <span
              className="tabular rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: `${getCategoryColor(
                  top_category.category,
                  top_category.color
                )}24`,
                color: getCategoryColor(top_category.category, top_category.color),
              }}
            >
              {Math.round(top_category.share_pct)}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${Math.min(100, Math.max(0, top_category.share_pct))}%`,
                backgroundColor: getCategoryColor(top_category.category, top_category.color),
              }}
            />
          </div>
          <p className="tabular mt-2 text-[11px] text-white/45">
            {pluralizeSubscriptions(top_category.count)} · нажмите для фильтра
          </p>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-white/45">Добавьте активные подписки</p>
      )}
    </button>
  );
};

interface KpiCardsProps {
  summary: DashboardSummary;
  currencies?: CurrencyItem[];
  onSelectCategory?: (category: string) => void;
  onOpenUpcoming?: () => void;
}

export const KpiCards: React.FC<KpiCardsProps> = ({
  summary,
  currencies,
  onSelectCategory,
  onOpenUpcoming,
}) => (
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <MonthlyKpiWidget summary={summary} currencies={currencies} />
    <YearlyKpiWidget summary={summary} currencies={currencies} />
    <UpcomingKpiWidget
      summary={summary}
      currencies={currencies}
      onOpenUpcoming={onOpenUpcoming}
    />
    <TopCategoryKpiWidget
      summary={summary}
      currencies={currencies}
      onSelectCategory={onSelectCategory}
    />
  </div>
);
