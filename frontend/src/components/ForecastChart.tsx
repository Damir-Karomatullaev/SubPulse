import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3, TrendingUp } from 'lucide-react';
import type { Currency, CurrencyItem, ForecastMonthItem } from '../types';
import { buildCurrencySymbolMap, formatCompactMoney, formatMoney, pluralizeCharges } from '../utils/format';
import { EmptyState } from './EmptyState';

type ForecastMode = 'actual_total' | 'normalized_total' | 'cumulative_total';
type ChartKind = 'area' | 'bar';

interface ForecastChartProps {
  data: ForecastMonthItem[];
  baseCurrency: Currency;
  currencies?: CurrencyItem[];
  customTitle?: string;
  defaultMode?: ForecastMode;
  defaultChartKind?: ChartKind;
}

const MODE_OPTIONS: Array<{
  id: ForecastMode;
  label: string;
  color: string;
  description: string;
}> = [
  {
    id: 'actual_total',
    label: 'Списания',
    color: '#0A84FF',
    description: 'Фактические списания по датам платежей',
  },
  {
    id: 'normalized_total',
    label: 'Ровный расход',
    color: '#64D2FF',
    description: 'Распределённая помесячная нагрузка',
  },
  {
    id: 'cumulative_total',
    label: 'Накопительно',
    color: '#BF5AF2',
    description: 'Сумма расходов нарастающим итогом за год',
  },
];

interface ForecastTooltipProps {
  active?: boolean;
  payload?: Array<{
    value: number;
    payload: ForecastMonthItem;
  }>;
  mode: ForecastMode;
  baseCurrency: Currency;
  symbolMap: Record<string, string>;
}

const ForecastTooltip: React.FC<ForecastTooltipProps> = ({
  active,
  payload,
  mode,
  baseCurrency,
  symbolMap,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  const meta = MODE_OPTIONS.find((m) => m.id === mode) ?? MODE_OPTIONS[0];

  return (
    <div className="rounded-xl border border-white/15 bg-[#12151E]/95 px-3.5 py-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.6)] backdrop-blur-xl">
      <p className="text-[11px] font-medium uppercase tracking-wider text-white/50">
        {row.label}
      </p>
      <div className="mt-1 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
        <span className="tabular text-[15px] font-semibold text-white">
          {formatMoney(row[mode], baseCurrency, undefined, symbolMap)}
        </span>
      </div>
      <div className="tabular mt-1 text-[11px] text-white/55">
        {row.charges_count > 0 ? pluralizeCharges(row.charges_count) : 'Без прямых списаний'}
      </div>
      {mode === 'cumulative_total' && (
        <div className="tabular mt-0.5 text-[11px] text-white/45">
          В этот месяц: {formatMoney(row.actual_total, baseCurrency, undefined, symbolMap)}
        </div>
      )}
    </div>
  );
};

export const ForecastChart: React.FC<ForecastChartProps> = ({
  data,
  baseCurrency,
  currencies,
  customTitle,
  defaultMode = 'actual_total',
  defaultChartKind = 'bar',
}) => {
  const [mode, setMode] = useState<ForecastMode>(defaultMode);
  const [chartKind, setChartKind] = useState<ChartKind>(defaultChartKind);
  const symbolMap = buildCurrencySymbolMap(currencies);

  useEffect(() => {
    setMode(defaultMode);
  }, [defaultMode]);

  useEffect(() => {
    setChartKind(defaultChartKind);
  }, [defaultChartKind]);

  const activeMeta = MODE_OPTIONS.find((m) => m.id === mode) ?? MODE_OPTIONS[0];
  const gradientId = `forecastGrad-${mode}`;

  const total12m =
    mode === 'cumulative_total'
      ? data[data.length - 1]?.cumulative_total ?? 0
      : data.reduce((sum, item) => sum + (item[mode] || 0), 0);

  const avgMonth =
    mode === 'cumulative_total'
      ? total12m / Math.max(1, data.length)
      : data.length > 0
        ? total12m / data.length
        : 0;

  return (
    <section className="glass-panel flex h-full flex-col rounded-2xl p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-white">
            {customTitle || 'Прогноз на 12 месяцев'}
          </h2>
          <p className="mt-0.5 text-[12px] text-white/50">{activeMeta.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Chart type toggle */}
          <div
            role="group"
            aria-label="Тип графика"
            className="segmented-track inline-flex items-center gap-0.5"
          >
            <button
              type="button"
              onClick={() => setChartKind('bar')}
              aria-label="Столбчатый график"
              title="Столбцы"
              className={`rounded-[8px] p-1.5 transition-all duration-150 ${
                chartKind === 'bar'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-white/45 hover:text-white/80'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setChartKind('area')}
              aria-label="Линейный график с областью"
              title="Область"
              className={`rounded-[8px] p-1.5 transition-all duration-150 ${
                chartKind === 'area'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-white/45 hover:text-white/80'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Mode segmented switch + summary pill */}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Режим прогноза"
          className="segmented-track inline-flex w-full overflow-x-auto sm:w-auto"
        >
          {MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  setMode(opt.id);
                  if (opt.id === 'cumulative_total') {
                    setChartKind('area');
                  }
                }}
                className={`flex-1 whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[12px] font-medium transition-all duration-150 sm:flex-none ${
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

        <div className="tabular flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
          <div className="whitespace-nowrap">
            <span className="text-white/45">За год: </span>
            <span
              className="font-semibold text-white"
              title={formatMoney(total12m, baseCurrency, undefined, symbolMap)}
            >
              {formatCompactMoney(total12m, baseCurrency, symbolMap, 1_000_000)}
            </span>
          </div>
          <div className="hidden whitespace-nowrap sm:block">
            <span className="text-white/45">В среднем: </span>
            <span
              className="font-semibold text-white/85"
              title={formatMoney(avgMonth, baseCurrency, undefined, symbolMap)}
            >
              {formatCompactMoney(avgMonth, baseCurrency, symbolMap, 1_000_000)}
            </span>
          </div>
        </div>
      </div>

      {/* Chart Area */}
      {data.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            compact
            icon={<TrendingUp className="h-6 w-6" />}
            title="Нет данных для прогноза"
            description="Добавьте подписки с датами следующего списания."
          />
        </div>
      ) : (
        <div className="mt-5 h-[320px] min-h-[300px] w-full flex-1">
          <ResponsiveContainer width="100%" height="100%">
            {chartKind === 'bar' ? (
              <BarChart data={data} margin={{ top: 10, right: 12, left: 6, bottom: 2 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={activeMeta.color} stopOpacity={0.95} />
                    <stop offset="100%" stopColor={activeMeta.color} stopOpacity={0.28} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  interval={0}
                  tick={{ fill: 'rgba(235,235,245,0.48)', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  dy={8}
                />
                <YAxis
                  tick={{ fill: 'rgba(235,235,245,0.42)', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value: number) =>
                    formatMoney(
                      value,
                      baseCurrency,
                      { compact: true, maximumFractionDigits: 1 },
                      symbolMap
                    )
                  }
                  width={92}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.045)', radius: 8 }}
                  content={
                    <ForecastTooltip
                      mode={mode}
                      baseCurrency={baseCurrency}
                      symbolMap={symbolMap}
                    />
                  }
                />
                <Bar
                  dataKey={mode}
                  fill={`url(#${gradientId})`}
                  radius={[8, 8, 2, 2]}
                  maxBarSize={38}
                  isAnimationActive={false}
                />
              </BarChart>
            ) : (
              <AreaChart data={data} margin={{ top: 10, right: 12, left: 6, bottom: 2 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={activeMeta.color} stopOpacity={0.38} />
                    <stop offset="100%" stopColor={activeMeta.color} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  interval={0}
                  tick={{ fill: 'rgba(235,235,245,0.48)', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  dy={8}
                />
                <YAxis
                  tick={{ fill: 'rgba(235,235,245,0.42)', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(value: number) =>
                    formatMoney(
                      value,
                      baseCurrency,
                      { compact: true, maximumFractionDigits: 1 },
                      symbolMap
                    )
                  }
                  width={92}
                />
                <Tooltip
                  cursor={{ stroke: 'rgba(255,255,255,0.16)', strokeDasharray: '3 3' }}
                  content={
                    <ForecastTooltip
                      mode={mode}
                      baseCurrency={baseCurrency}
                      symbolMap={symbolMap}
                    />
                  }
                />
                <Area
                  type="monotone"
                  dataKey={mode}
                  stroke={activeMeta.color}
                  strokeWidth={2.5}
                  fill={`url(#${gradientId})`}
                  activeDot={{
                    r: 5,
                    fill: activeMeta.color,
                    stroke: '#0B0D12',
                    strokeWidth: 2,
                  }}
                  isAnimationActive={false}
                />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
