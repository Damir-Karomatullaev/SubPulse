import React from 'react';
import {
  CalendarDays,
  CreditCard,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import type { Currency, CurrencyItem, NavTab } from '../types';
import {
  buildCurrencySymbolMap,
  formatCompactMoney,
  formatCurrencyLabel,
  formatMoney,
  getCurrencySymbol,
} from '../utils/format';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeCount: number;
  overdueCount?: number;
  monthlyTotal: number;
  monthlyBudget: number;
  budgetUsagePct: number;
  displayCurrency: Currency;
  baseCurrency: Currency;
  currencies: CurrencyItem[];
  onChangeDisplayCurrency: (currency: Currency) => void;
  onAddSubscription: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'subscriptions', label: 'Подписки', icon: CreditCard },
  { id: 'calendar', label: 'Календарь', icon: CalendarDays },
  { id: 'history', label: 'История', icon: History },
  { id: 'csv', label: 'Импорт / Экспорт', icon: FileSpreadsheet },
  { id: 'settings', label: 'Настройки', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  activeCount,
  overdueCount = 0,
  monthlyTotal,
  monthlyBudget,
  budgetUsagePct,
  displayCurrency,
  baseCurrency,
  currencies,
  onChangeDisplayCurrency,
  onAddSubscription,
  mobileOpen,
  onCloseMobile,
}) => {
  const symbolMap = buildCurrencySymbolMap(currencies);
  const isPreviewMode = displayCurrency !== baseCurrency;
  const effectiveCurrencies =
    currencies.length > 0
      ? currencies
      : [
          { code: 'RUB', symbol: '₽', name: 'Российский рубль' },
          { code: 'USD', symbol: '$', name: 'Доллар США' },
          { code: 'EUR', symbol: '€', name: 'Евро' },
        ];
  const safePct = Math.max(0, Math.min(100, budgetUsagePct));
  const budgetColor =
    budgetUsagePct >= 100
      ? '#FF453A'
      : budgetUsagePct >= 80
        ? '#FF9F0A'
        : '#30D158';

  const content = (
    <div className="flex h-full flex-col justify-between p-4">
      {/* Top: Brand + Traffic lights + Nav */}
      <div>
        <div className="mb-5 flex items-center justify-between px-1.5">
          <div className="flex items-center gap-3">
            {/* SubPulse macOS icon mark */}
            <div
              className="flex h-9 w-9 items-center justify-center rounded-[11px] shadow-[0_6px_20px_-4px_rgba(10,132,255,0.55),inset_0_1px_0_rgba(255,255,255,0.3)]"
              style={{
                background: 'linear-gradient(135deg, #0A84FF 0%, #5E5CE6 55%, #BF5AF2 100%)',
              }}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 text-white" fill="none">
                <path
                  d="M3 13h3.5l2.2-6 3.6 10 2.3-6 1.9 2H21"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[15.5px] font-semibold tracking-tight text-white">
                  SubPulse
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/50">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    overdueCount > 0 ? 'bg-[#FF453A]' : 'bg-[#30D158]'
                  }`}
                  style={{
                    boxShadow:
                      overdueCount > 0
                        ? '0 0 8px rgba(255,69,58,0.65)'
                        : '0 0 8px rgba(48,209,88,0.6)',
                  }}
                />
                <span className="truncate">
                  {overdueCount > 0 ? `Просрочено: ${overdueCount}` : 'Всё в норме'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Закрыть меню"
            className="rounded-lg p-1.5 text-white/50 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onAddSubscription();
            onCloseMobile();
          }}
          className="macos-btn-primary mb-5 flex w-full items-center justify-center gap-2 rounded-[11px] px-3.5 py-2.5 text-[13px] font-medium"
        >
          <Plus className="h-4 w-4" strokeWidth={2.4} />
          Новая подписка
        </button>

        <nav aria-label="Основная навигация" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onCloseMobile();
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`group flex w-full items-center justify-between rounded-[11px] px-3 py-2.5 text-[13px] font-medium transition-all duration-150 ${
                  isActive
                    ? 'bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                    : 'text-white/60 hover:bg-white/[0.055] hover:text-white/90'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 transition-colors ${
                      isActive ? 'text-[#0A84FF]' : 'text-white/45 group-hover:text-white/75'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.id === 'subscriptions' && (
                  <span
                    className={`tabular rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isActive
                        ? 'bg-[#0A84FF]/25 text-[#64D2FF]'
                        : 'bg-white/[0.07] text-white/55'
                    }`}
                  >
                    {activeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom: Budget mini-card + Currency switcher */}
      <div className="space-y-3 pt-4">
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-white/55">Бюджет месяца</span>
            <span className="tabular font-semibold" style={{ color: budgetColor }}>
              {Math.round(budgetUsagePct)}%
            </span>
          </div>
          <div
            className="mt-1.5 space-y-0.5"
            title={`${formatMoney(monthlyTotal, displayCurrency, undefined, symbolMap)} из ${formatMoney(monthlyBudget, displayCurrency, undefined, symbolMap)}`}
          >
            <div className="tabular truncate text-[15px] font-semibold text-white">
              {formatCompactMoney(monthlyTotal, displayCurrency, symbolMap, 1_000_000)}
            </div>
            <div className="tabular truncate text-[11px] text-white/45">
              из {formatCompactMoney(monthlyBudget, displayCurrency, symbolMap, 1_000_000)}
            </div>
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${safePct}%`,
                backgroundColor: budgetColor,
                boxShadow: `0 0 10px ${budgetColor}66`,
              }}
            />
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-1 px-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-white/40">
              Показывать в
            </span>
            {isPreviewMode && (
              <span
                title={`Реальная базовая валюта в настройках: ${baseCurrency}`}
                className="rounded-md bg-[#0A84FF]/18 px-1.5 py-0.5 text-[9.5px] font-medium text-[#64D2FF]"
              >
                обзор
              </span>
            )}
          </div>
          {effectiveCurrencies.length <= 3 ? (
            <div
              role="group"
              aria-label="Валюта просмотра"
              className="grid gap-1 rounded-[10px] bg-black/30 p-0.5"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, effectiveCurrencies.length)}, minmax(0, 1fr))`,
              }}
            >
              {effectiveCurrencies.map((cur) => {
                const active = displayCurrency === cur.code;
                return (
                  <button
                    key={cur.code}
                    type="button"
                    onClick={() => {
                      if (!active) onChangeDisplayCurrency(cur.code);
                    }}
                    className={`truncate rounded-[8px] px-1 py-1.5 text-[11.5px] font-medium transition-all duration-150 ${
                      active
                        ? 'bg-white/[0.14] text-white shadow-[0_1px_4px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.12)]'
                        : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    {formatCurrencyLabel(
                      cur.code,
                      cur.symbol || getCurrencySymbol(cur.code, currencies)
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              aria-label="Валюта просмотра"
              value={displayCurrency}
              onChange={(e) => {
                if (e.target.value && e.target.value !== displayCurrency) {
                  onChangeDisplayCurrency(e.target.value);
                }
              }}
              className="glass-input w-full rounded-[10px] px-2.5 py-2 text-[12.5px] font-medium"
            >
              {effectiveCurrencies.map((cur) => (
                <option key={cur.code} value={cur.code}>
                  {formatCurrencyLabel(
                    cur.code,
                    cur.symbol || getCurrencySymbol(cur.code, currencies)
                  )}{' '}
                  — {cur.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed translucent sidebar */}
      <aside className="hidden w-[252px] shrink-0 lg:block">
        <div className="sticky top-0 h-screen border-r border-white/[0.07] bg-[#10131B]/65 backdrop-blur-2xl">
          {content}
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-sm animate-fade-in"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[268px] border-r border-white/[0.1] bg-[#12151E]/95 backdrop-blur-2xl shadow-2xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
};
