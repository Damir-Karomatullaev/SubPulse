import React from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { PieChart as PieChartIcon } from 'lucide-react';
import type { CategoryBreakdownItem, Currency, CurrencyItem } from '../types';
import {
  buildCurrencySymbolMap,
  formatCompactMoney,
  formatMoney,
  getCategoryColor,
  pluralizeSubscriptions,
} from '../utils/format';
import { EmptyState } from './EmptyState';

interface CategoryChartProps {
  data: CategoryBreakdownItem[];
  totalMonthly: number;
  baseCurrency: Currency;
  currencies?: CurrencyItem[];
  customTitle?: string;
  onSelectCategory: (category: string) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload: CategoryBreakdownItem & { resolvedColor: string };
  }>;
  baseCurrency: Currency;
  symbolMap: Record<string, string>;
}

const CategoryTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  baseCurrency,
  symbolMap,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;

  return (
    <div className="rounded-xl border border-white/15 bg-[#12151E]/95 px-3.5 py-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.6)] backdrop-blur-xl">
      <div className="flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: item.resolvedColor }}
        />
        <span className="text-[12px] font-semibold text-white">{item.category}</span>
      </div>
      <div className="tabular mt-1.5 text-[14px] font-semibold text-white">
        {formatMoney(item.monthly_amount, baseCurrency, undefined, symbolMap)}
        <span className="ml-1 text-[11px] font-normal text-white/50">/мес.</span>
      </div>
      <div className="tabular mt-0.5 flex items-center justify-between gap-4 text-[11px] text-white/55">
        <span>{pluralizeSubscriptions(item.count)}</span>
        <span className="font-medium text-white/80">{Math.round(item.share_pct)}%</span>
      </div>
    </div>
  );
};

export const CategoryChart: React.FC<CategoryChartProps> = ({
  data,
  totalMonthly,
  baseCurrency,
  currencies,
  customTitle,
  onSelectCategory,
}) => {
  const symbolMap = buildCurrencySymbolMap(currencies);
  const chartData = data.map((item) => ({
    ...item,
    resolvedColor: getCategoryColor(item.category, item.color),
  }));

  return (
    <section className="glass-panel flex h-full flex-col rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-white">
            {customTitle || 'Распределение по категориям'}
          </h2>
          <p className="mt-0.5 text-[12px] text-white/50">
            Нажмите на сегмент или строку, чтобы отфильтровать
          </p>
        </div>
      </div>

      {chartData.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            compact
            icon={<PieChartIcon className="h-6 w-6" />}
            title="Пока нет данных"
            description="Добавьте активные подписки, чтобы увидеть структуру ежемесячных расходов."
          />
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col gap-5">
          {/* Donut Chart */}
          <div className="relative mx-auto h-[220px] w-full max-w-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="monthly_amount"
                  nameKey="category"
                  cx="50%"
                  cy="50%"
                  innerRadius={68}
                  outerRadius={94}
                  paddingAngle={3}
                  cornerRadius={6}
                  stroke="none"
                  isAnimationActive={false}
                  onClick={(entry) => {
                    if (entry?.category) onSelectCategory(entry.category);
                  }}
                  className="cursor-pointer"
                >
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.category}
                      fill={entry.resolvedColor}
                      className="transition-opacity duration-150 hover:opacity-85"
                    />
                  ))}
                </Pie>
                <Tooltip
                  content={
                    <CategoryTooltip baseCurrency={baseCurrency} symbolMap={symbolMap} />
                  }
                />
              </PieChart>
            </ResponsiveContainer>

            {/* Centered Total */}
            {(() => {
              const fullCenterText = formatMoney(
                totalMonthly,
                baseCurrency,
                undefined,
                symbolMap
              );
              const compactCenterText = formatCompactMoney(
                totalMonthly,
                baseCurrency,
                symbolMap,
                100_000
              );
              const displayCenter =
                fullCenterText.length > 11 ? compactCenterText : fullCenterText;
              const centerFontClass =
                displayCenter.length >= 13
                  ? 'text-[13px]'
                  : displayCenter.length >= 10
                    ? 'text-[15.5px]'
                    : 'text-[18.5px]';

              return (
                <div
                  className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-9 text-center"
                  title={fullCenterText}
                >
                  <span className="text-[10px] font-medium uppercase tracking-wider text-white/45">
                    В месяц
                  </span>
                  <span
                    className={`tabular mt-0.5 max-w-[122px] leading-tight font-semibold tracking-tight text-white ${centerFontClass}`}
                  >
                    {displayCenter}
                  </span>
                  <span className="tabular mt-0.5 text-[10.5px] text-white/45">
                    {chartData.length} катег.
                  </span>
                </div>
              );
            })()}
          </div>

          {/* Interactive Legend List */}
          <div className="space-y-1.5 pr-1">
            {chartData.map((item) => (
              <button
                key={item.category}
                type="button"
                onClick={() => onSelectCategory(item.category)}
                className="group flex w-full flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06]"
              >
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: item.resolvedColor,
                        boxShadow: `0 0 8px ${item.resolvedColor}66`,
                      }}
                    />
                    <span className="truncate font-medium text-white/85 group-hover:text-white">
                      {item.category}
                    </span>
                    <span className="tabular shrink-0 text-[11px] text-white/40">
                      {item.count}
                    </span>
                  </span>
                  <span className="tabular flex shrink-0 items-center gap-2">
                    <span
                      className="font-semibold text-white/90"
                      title={formatMoney(item.monthly_amount, baseCurrency, undefined, symbolMap)}
                    >
                      {formatCompactMoney(item.monthly_amount, baseCurrency, symbolMap, 1_000_000)}
                    </span>
                    <span className="w-8 text-right text-[11px] text-white/45">
                      {Math.round(item.share_pct)}%
                    </span>
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
                  <div
                    className="h-full rounded-full transition-all duration-500 ease-out"
                    style={{
                      width: `${Math.min(100, Math.max(2, item.share_pct))}%`,
                      backgroundColor: item.resolvedColor,
                    }}
                  />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
