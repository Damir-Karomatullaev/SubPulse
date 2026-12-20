import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  EyeOff,
  GripVertical,
  LayoutGrid,
  Plus,
  RotateCcw,
  Settings2,
  X,
} from 'lucide-react';
import type {
  CurrencyItem,
  DashboardSummary,
  DashboardWidgetConfig,
  DashboardWidgetSettings,
  Subscription,
  WidgetType,
  WidgetWidth,
} from '../types';
import { DEFAULT_DASHBOARD_LAYOUT } from '../utils/format';
import { CategoryChart } from './CategoryChart';
import { ForecastChart } from './ForecastChart';
import {
  MonthlyKpiWidget,
  TopCategoryKpiWidget,
  UpcomingKpiWidget,
  YearlyKpiWidget,
} from './KpiCards';
import { UpcomingCharges } from './UpcomingCharges';

interface OverviewBuilderProps {
  summary: DashboardSummary;
  currencies: CurrencyItem[];
  editMode: boolean;
  layout: DashboardWidgetConfig[];
  onChangeLayout: (nextWidgets: DashboardWidgetConfig[]) => void;
  onResetLayout: () => void;
  onExitEditMode: () => void;
  onSelectCategory: (category: string) => void;
  onOpenUpcoming: () => void;
  onEditSubscription: (subscription: Subscription) => void;
  onMarkPaid?: (subscription: Subscription) => Promise<void>;
}

const WIDTH_CLASSES: Record<WidgetWidth, string> = {
  compact: 'sm:col-span-1 xl:col-span-3',
  medium: 'sm:col-span-2 xl:col-span-5',
  half: 'sm:col-span-1 xl:col-span-6',
  large: 'sm:col-span-2 xl:col-span-7',
  wide: 'sm:col-span-2 xl:col-span-12',
};

const WIDTH_OPTIONS: Array<{ value: WidgetWidth; label: string }> = [
  { value: 'compact', label: 'Компактная' },
  { value: 'medium', label: 'Средняя' },
  { value: 'half', label: 'Половина' },
  { value: 'large', label: 'Широкая+' },
  { value: 'wide', label: 'На всю ширину' },
];

const WIDGET_META: Record<WidgetType, { label: string; description: string }> = {
  kpi_monthly: {
    label: 'Сумма в месяц',
    description: 'Месячные расходы и прогресс бюджета',
  },
  kpi_yearly: {
    label: 'Сумма в год',
    description: 'Годовой эквивалент и число активных подписок',
  },
  kpi_upcoming: {
    label: 'Ближайшие списания (KPI)',
    description: 'Сумма и следующий платёж за выбранный период',
  },
  kpi_top_category: {
    label: 'Топ категория',
    description: 'Категория с наибольшими тратами в месяц',
  },
  category_chart: {
    label: 'Распределение по категориям',
    description: 'Круговая диаграмма и интерактивный список',
  },
  forecast_chart: {
    label: 'Прогноз на 12 месяцев',
    description: 'График фактических, ровных и накопительных трат',
  },
  upcoming_list: {
    label: 'Список предстоящих списаний',
    description: 'Карточки будущих платежей с переключением горизонта',
  },
};

const DAY_CHOICES = [7, 14, 30, 60, 90] as const;

export const OverviewBuilder: React.FC<OverviewBuilderProps> = ({
  summary,
  currencies,
  editMode,
  layout,
  onChangeLayout,
  onResetLayout,
  onExitEditMode,
  onSelectCategory,
  onOpenUpcoming,
  onEditSubscription,
  onMarkPaid,
}) => {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [settingsOpenId, setSettingsOpenId] = useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const dragIdRef = useRef<string | null>(null);

  const effectiveLayout = useMemo(
    () => (layout.length > 0 ? layout : DEFAULT_DASHBOARD_LAYOUT),
    [layout]
  );

  const visibleWidgets = useMemo(
    () => effectiveLayout.filter((w) => w.visible),
    [effectiveLayout]
  );
  const hiddenWidgets = useMemo(
    () => effectiveLayout.filter((w) => !w.visible),
    [effectiveLayout]
  );

  const updateWidget = (id: string, patch: Partial<DashboardWidgetConfig>) => {
    const next = effectiveLayout.map((w) => (w.id === id ? { ...w, ...patch } : w));
    onChangeLayout(next);
  };

  const updateWidgetSettings = (
    id: string,
    settingsPatch: Partial<DashboardWidgetSettings>
  ) => {
    const next = effectiveLayout.map((w) =>
      w.id === id ? { ...w, settings: { ...(w.settings ?? {}), ...settingsPatch } } : w
    );
    onChangeLayout(next);
  };

  const hideWidget = (id: string) => {
    if (settingsOpenId === id) setSettingsOpenId(null);
    updateWidget(id, { visible: false });
  };

  const showWidget = (id: string) => {
    updateWidget(id, { visible: true });
    if (hiddenWidgets.length <= 1) {
      setCatalogOpen(false);
    }
  };

  const moveVisibleWidget = (id: string, direction: -1 | 1) => {
    const visIdx = visibleWidgets.findIndex((w) => w.id === id);
    const targetVisIdx = visIdx + direction;
    if (visIdx === -1 || targetVisIdx < 0 || targetVisIdx >= visibleWidgets.length) {
      return;
    }
    const targetId = visibleWidgets[targetVisIdx].id;
    const next = [...effectiveLayout];
    const idxA = next.findIndex((w) => w.id === id);
    const idxB = next.findIndex((w) => w.id === targetId);
    if (idxA === -1 || idxB === -1) return;
    [next[idxA], next[idxB]] = [next[idxB], next[idxA]];
    onChangeLayout(next);
  };

  const reorderByDrop = (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const next = [...effectiveLayout];
    const fromIdx = next.findIndex((w) => w.id === sourceId);
    const toIdx = next.findIndex((w) => w.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChangeLayout(next);
  };

  const renderWidgetBody = (widget: DashboardWidgetConfig) => {
    const customTitle = widget.title?.trim() || undefined;
    const days = widget.settings?.days;

    switch (widget.type) {
      case 'kpi_monthly':
        return (
          <MonthlyKpiWidget
            summary={summary}
            currencies={currencies}
            customTitle={customTitle}
          />
        );
      case 'kpi_yearly':
        return (
          <YearlyKpiWidget
            summary={summary}
            currencies={currencies}
            customTitle={customTitle}
          />
        );
      case 'kpi_upcoming':
        return (
          <UpcomingKpiWidget
            summary={summary}
            currencies={currencies}
            customTitle={customTitle}
            days={days ?? 7}
            onOpenUpcoming={onOpenUpcoming}
          />
        );
      case 'kpi_top_category':
        return (
          <TopCategoryKpiWidget
            summary={summary}
            currencies={currencies}
            customTitle={customTitle}
            onSelectCategory={onSelectCategory}
          />
        );
      case 'category_chart':
        return (
          <CategoryChart
            data={summary.by_category}
            totalMonthly={summary.monthly_total}
            baseCurrency={summary.base_currency}
            currencies={currencies}
            customTitle={customTitle}
            onSelectCategory={onSelectCategory}
          />
        );
      case 'forecast_chart':
        return (
          <ForecastChart
            data={summary.forecast_12m}
            baseCurrency={summary.base_currency}
            currencies={currencies}
            customTitle={customTitle}
            defaultMode={widget.settings?.forecast_mode ?? 'actual_total'}
            defaultChartKind={widget.settings?.chart_kind ?? 'bar'}
          />
        );
      case 'upcoming_list':
        return (
          <UpcomingCharges
            items7d={summary.upcoming_7d_items}
            items30d={summary.upcoming_30d_items}
            allUpcomingItems={summary.upcoming_90d_items}
            baseCurrency={summary.base_currency}
            currencies={currencies}
            customTitle={customTitle}
            defaultDays={days ?? 7}
            onEdit={onEditSubscription}
            onViewCalendar={onOpenUpcoming}
            onMarkPaid={onMarkPaid}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Edit Mode Floating Toolbar */}
      {editMode && (
        <div className="sticky top-[68px] z-20 flex flex-col gap-3 rounded-2xl border border-[#0A84FF]/35 bg-[#121622]/95 p-3.5 shadow-[0_14px_38px_rgba(0,0,0,0.55)] backdrop-blur-2xl sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/20 text-[#64D2FF]">
              <LayoutGrid className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[13px] font-semibold text-white">
                Режим настройки обзора
              </p>
              <p className="text-[11px] text-white/55">
                Перетаскивайте карточки или используйте стрелки ← / → · изменения сохраняются автоматически
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Add hidden widget dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCatalogOpen((prev) => !prev)}
                className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12px] font-medium"
              >
                <Plus className="h-3.5 w-3.5 text-[#64D2FF]" />
                Добавить виджет
                {hiddenWidgets.length > 0 && (
                  <span className="tabular rounded-full bg-[#0A84FF]/25 px-1.5 py-0.5 text-[10px] font-semibold text-[#9ED2FF]">
                    {hiddenWidgets.length}
                  </span>
                )}
              </button>

              {catalogOpen && (
                <div className="animate-scale-in absolute right-0 top-[calc(100%+8px)] z-30 w-72 rounded-2xl border border-white/[0.16] bg-[#161924] p-2.5 shadow-[0_18px_46px_rgba(0,0,0,0.82)]">
                  <div className="mb-1.5 flex items-center justify-between px-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">
                      Скрытые виджеты
                    </span>
                    <button
                      type="button"
                      onClick={() => setCatalogOpen(false)}
                      className="rounded-md p-0.5 text-white/45 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {hiddenWidgets.length === 0 ? (
                    <p className="px-2 py-3 text-center text-[12px] text-white/45">
                      Все доступные виджеты уже на экране.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {hiddenWidgets.map((w) => {
                        const meta = WIDGET_META[w.type];
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => showWidget(w.id)}
                            className="flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[0.08]"
                          >
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-white">
                                {w.title?.trim() || meta.label}
                              </div>
                              <div className="text-[11px] text-white/45">
                                {meta.description}
                              </div>
                            </div>
                            <Plus className="mt-0.5 h-4 w-4 shrink-0 text-[#64D2FF]" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setSettingsOpenId(null);
                setCatalogOpen(false);
                onResetLayout();
              }}
              className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12px] font-medium text-white/80"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Сбросить раскладку
            </button>

            <button
              type="button"
              onClick={() => {
                setSettingsOpenId(null);
                setCatalogOpen(false);
                onExitEditMode();
              }}
              className="macos-btn-primary inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-[12px] font-medium"
            >
              <Check className="h-3.5 w-3.5" />
              Готово
            </button>
          </div>
        </div>
      )}

      {/* Empty visible state */}
      {visibleWidgets.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center">
          <LayoutGrid className="mx-auto h-8 w-8 text-white/35" />
          <h3 className="mt-3 text-[15px] font-semibold text-white">
            Все виджеты скрыты
          </h3>
          <p className="mt-1 text-[12.5px] text-white/50">
            Добавьте нужные панели из каталога или верните стандартную раскладку.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onResetLayout}
              className="macos-btn-primary inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-[12.5px] font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Сбросить раскладку
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-12">
          {visibleWidgets.map((widget, visIndex) => {
            const widthClass = WIDTH_CLASSES[widget.width] ?? 'xl:col-span-6';
            const isDragged = draggedId === widget.id;
            const isDragTarget = dragOverId === widget.id && draggedId !== widget.id;
            const isSettingsOpen = editMode && settingsOpenId === widget.id;
            const meta = WIDGET_META[widget.type];

            return (
              <div
                key={widget.id}
                draggable={editMode && !isSettingsOpen}
                onDragStart={(e) => {
                  if (!editMode) return;
                  dragIdRef.current = widget.id;
                  setDraggedId(widget.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', widget.id);
                }}
                onDragOver={(e) => {
                  if (!editMode) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverId !== widget.id) setDragOverId(widget.id);
                }}
                onDragLeave={() => {
                  if (dragOverId === widget.id) setDragOverId(null);
                }}
                onDrop={(e) => {
                  if (!editMode) return;
                  e.preventDefault();
                  const sourceId =
                    dragIdRef.current || e.dataTransfer.getData('text/plain');
                  if (sourceId) reorderByDrop(sourceId, widget.id);
                  dragIdRef.current = null;
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                onDragEnd={() => {
                  dragIdRef.current = null;
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                className={`relative flex flex-col transition-all duration-150 ${widthClass} ${
                  isDragged ? 'opacity-50 scale-[0.98]' : ''
                } ${
                  isDragTarget
                    ? 'rounded-2xl ring-2 ring-[#0A84FF] ring-offset-2 ring-offset-[#0B0D12]'
                    : ''
                }`}
              >
                {/* Editing Overlay Header Bar */}
                {editMode && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-white/[0.12] bg-[#161B29]/95 px-2.5 py-1.5 shadow-lg">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        title="Перетащите для изменения порядка"
                        className="cursor-grab text-white/45 hover:text-white active:cursor-grabbing"
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <span className="truncate text-[11.5px] font-medium text-white/85">
                        {widget.title?.trim() || meta.label}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={visIndex === 0}
                        onClick={() => moveVisibleWidget(widget.id, -1)}
                        title="Переместить левее / выше"
                        aria-label="Переместить левее"
                        className="rounded-md p-1 text-white/55 hover:bg-white/10 hover:text-white disabled:opacity-25"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={visIndex === visibleWidgets.length - 1}
                        onClick={() => moveVisibleWidget(widget.id, 1)}
                        title="Переместить правее / ниже"
                        aria-label="Переместить правее"
                        className="rounded-md p-1 text-white/55 hover:bg-white/10 hover:text-white disabled:opacity-25"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSettingsOpenId((prev) =>
                            prev === widget.id ? null : widget.id
                          )
                        }
                        title="Параметры виджета"
                        aria-label="Параметры виджета"
                        className={`rounded-md p-1 transition-colors ${
                          isSettingsOpen
                            ? 'bg-[#0A84FF]/25 text-[#64D2FF]'
                            : 'text-white/55 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => hideWidget(widget.id)}
                        title="Скрыть виджет"
                        aria-label="Скрыть виджет"
                        className="rounded-md p-1 text-white/55 hover:bg-[#FF453A]/20 hover:text-[#FF8982]"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Widget Settings Editor */}
                {isSettingsOpen && (
                  <div className="animate-fade-in mb-2 space-y-3 rounded-xl border border-[#0A84FF]/35 bg-[#121826]/95 p-3.5 shadow-xl">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/60">
                        Заголовок (пусто — по умолчанию)
                      </label>
                      <input
                        type="text"
                        value={widget.title ?? ''}
                        onChange={(e) =>
                          updateWidget(widget.id, { title: e.target.value })
                        }
                        placeholder={meta.label}
                        className="glass-input w-full rounded-[9px] px-2.5 py-1.5 text-[12px]"
                      />
                    </div>

                    <div>
                      <span className="mb-1.5 block text-[11px] font-medium text-white/60">
                        Ширина карточки
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {WIDTH_OPTIONS.map((opt) => {
                          const active = widget.width === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                updateWidget(widget.id, { width: opt.value })
                              }
                              className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'bg-[#0A84FF] text-white'
                                  : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {(widget.type === 'kpi_upcoming' ||
                      widget.type === 'upcoming_list') && (
                      <div>
                        <span className="mb-1.5 block text-[11px] font-medium text-white/60">
                          Горизонт списаний (дней)
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {DAY_CHOICES.map((d) => {
                            const active = (widget.settings?.days ?? 7) === d;
                            return (
                              <button
                                key={d}
                                type="button"
                                onClick={() =>
                                  updateWidgetSettings(widget.id, { days: d })
                                }
                                className={`tabular rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  active
                                    ? 'bg-[#FF9F0A]/25 text-[#FFB340] ring-1 ring-inset ring-[#FF9F0A]/40'
                                    : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'
                                }`}
                              >
                                {d} дн.
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {widget.type === 'forecast_chart' && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <span className="mb-1.5 block text-[11px] font-medium text-white/60">
                            Режим по умолчанию
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {(
                              [
                                { id: 'actual_total', label: 'Списания' },
                                { id: 'normalized_total', label: 'Ровный расход' },
                                { id: 'cumulative_total', label: 'Накопительно' },
                              ] as const
                            ).map((m) => {
                              const active =
                                (widget.settings?.forecast_mode ?? 'actual_total') ===
                                m.id;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() =>
                                    updateWidgetSettings(widget.id, {
                                      forecast_mode: m.id,
                                    })
                                  }
                                  className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'bg-[#0A84FF]/25 text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/40'
                                      : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'
                                  }`}
                                >
                                  {m.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <span className="mb-1.5 block text-[11px] font-medium text-white/60">
                            Тип графика
                          </span>
                          <div className="flex gap-1">
                            {(
                              [
                                { id: 'bar', label: 'Bar (столбцы)' },
                                { id: 'area', label: 'Area (область)' },
                              ] as const
                            ).map((k) => {
                              const active =
                                (widget.settings?.chart_kind ?? 'bar') === k.id;
                              return (
                                <button
                                  key={k.id}
                                  type="button"
                                  onClick={() =>
                                    updateWidgetSettings(widget.id, {
                                      chart_kind: k.id,
                                    })
                                  }
                                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'bg-[#BF5AF2]/25 text-[#DA9EFF] ring-1 ring-inset ring-[#BF5AF2]/40'
                                      : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'
                                  }`}
                                >
                                  {k.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Actual Widget Card */}
                <div
                  className={`flex-1 ${
                    editMode ? 'pointer-events-none select-none opacity-95' : ''
                  }`}
                >
                  {renderWidgetBody(widget)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
