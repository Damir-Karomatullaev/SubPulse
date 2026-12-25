import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileSpreadsheet,
  LayoutGrid,
  Menu,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { dataClient } from './data';
import { autoSyncController } from './data/autoSync';
import { isAndroidNative, rescheduleBillingNotifications } from './data/notifications';
import { loadNotificationPrefs } from './components/NotificationsPanel';
import { SyncStatusPill } from './components/SyncStatusPill';
import { CalendarView } from './components/CalendarView';
import { CsvModal } from './components/CsvModal';
import { HistoryView } from './components/HistoryView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OverviewBuilder } from './components/OverviewBuilder';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { DashboardSkeleton, TableSkeleton } from './components/Skeletons';
import { SubscriptionModal } from './components/SubscriptionModal';
import { SubscriptionTable } from './components/SubscriptionTable';
import { ToastStack } from './components/Toast';
import type {
  AppSettings,
  Currency,
  CurrencyCreatePayload,
  CurrencyItem,
  CurrencyUpdatePayload,
  DashboardSummary,
  DashboardWidgetConfig,
  NavTab,
  PaymentHistoryListResponse,
  RatesRefreshResponse,
  Subscription,
  SubscriptionFilters,
  SubscriptionPayload,
  SubscriptionTemplate,
  TemplatePayload,
  ToastItem,
} from './types';
import { DEFAULT_DASHBOARD_LAYOUT, convertCurrencyLocal, formatFullDate } from './utils/format';

const DEFAULT_FILTERS: SubscriptionFilters = {
  search: '',
  status: 'all',
  category: '',
  currency: '',
  sort_by: 'next_billing_date',
  sort_dir: 'asc',
};

const DEFAULT_SETTINGS: AppSettings = {
  base_currency: 'RUB',
  monthly_budget: 15000,
  exchange_rates: { RUB: 1, USD: 92, EUR: 100 },
  rates_last_updated_at: '',
  rates_last_source: 'manual',
};

const TAB_META: Record<NavTab, { title: string; subtitle: string }> = {
  overview: {
    title: 'Обзор расходов',
    subtitle: 'Аналитика регулярных платежей, бюджет и прогноз на год',
  },
  subscriptions: {
    title: 'Подписки',
    subtitle: 'Управляйте активными и приостановленными сервисами',
  },
  calendar: {
    title: 'Календарь списаний',
    subtitle: 'Ближайшие платежи, сгруппированные по горизонтам',
  },
  history: {
    title: 'История платежей',
    subtitle: 'Фактические автоматические и ручные списания',
  },
  csv: {
    title: 'Импорт и экспорт CSV',
    subtitle: 'Резервная копия и массовая загрузка подписок',
  },
  settings: {
    title: 'Настройки',
    subtitle: 'Базовая валюта, курсы, автообновление и быстрые шаблоны',
  },
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [currencies, setCurrencies] = useState<CurrencyItem[]>([]);
  const [templates, setTemplates] = useState<SubscriptionTemplate[]>([]);
  const [dashboardLayout, setDashboardLayout] = useState<DashboardWidgetConfig[]>(
    DEFAULT_DASHBOARD_LAYOUT
  );
  const [overviewEditMode, setOverviewEditMode] = useState(false);
  const [allSubscriptions, setAllSubscriptions] = useState<Subscription[]>([]);
  const [filteredSubscriptions, setFilteredSubscriptions] = useState<Subscription[]>([]);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [filters, setFilters] = useState<SubscriptionFilters>(DEFAULT_FILTERS);

  const [payments, setPayments] = useState<PaymentHistoryListResponse | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [historyMonth, setHistoryMonth] = useState('');

  const [initialLoading, setInitialLoading] = useState(true);
  const [tableLoading, setTableLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [displayCurrency, setDisplayCurrency] = useState<Currency>('RUB');
  const displayCurrencyInitialized = useRef(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSubscription, setEditingSubscription] = useState<Subscription | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const hasLoadedOnce = useRef(false);

  const pushToast = useCallback(
    (type: ToastItem['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const fetchFiltered = useCallback(async (activeFilters: SubscriptionFilters) => {
    setTableLoading(true);
    try {
      const res = await dataClient.getSubscriptions(activeFilters);
      setFilteredSubscriptions(res.items);
      setFilteredTotal(res.total);
    } finally {
      setTableLoading(false);
    }
  }, []);

  const fetchPayments = useCallback(async (month: string) => {
    setPaymentsLoading(true);
    try {
      const res = await dataClient.getPayments(month || undefined);
      setPayments(res);
    } catch (err) {
      pushToast(
        'error',
        'Не удалось загрузить историю платежей',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setPaymentsLoading(false);
    }
  }, [pushToast]);

  const loadAll = useCallback(
    async (opts?: { silent?: boolean; filtersOverride?: SubscriptionFilters }) => {
      const currentFilters = opts?.filtersOverride ?? filters;
      if (!opts?.silent && !hasLoadedOnce.current) {
        setInitialLoading(true);
      } else {
        setRefreshing(true);
      }
      setBackendError(null);

      try {
        const [
          summaryRes,
          settingsRes,
          allRes,
          filteredRes,
          currenciesRes,
          templatesRes,
          layoutRes,
        ] = await Promise.all([
          dataClient.getDashboardSummary(),
          dataClient.getSettings(),
          dataClient.getSubscriptions({
            status: 'all',
            sort_by: 'next_billing_date',
            sort_dir: 'asc',
          }),
          dataClient.getSubscriptions(currentFilters),
          dataClient.getCurrencies(),
          dataClient.getTemplates(),
          dataClient.getDashboardLayout(),
        ]);

        setSummary(summaryRes);
        setSettings({
          ...settingsRes,
          rates_last_updated_at:
            settingsRes.rates_last_updated_at || currenciesRes.rates_last_updated_at || '',
          rates_last_source:
            settingsRes.rates_last_source || currenciesRes.rates_last_source || 'manual',
        });
        setAllSubscriptions(allRes.items);
        setFilteredSubscriptions(filteredRes.items);
        setFilteredTotal(filteredRes.total);
        setCurrencies(currenciesRes.items);
        if (!displayCurrencyInitialized.current) {
          setDisplayCurrency(settingsRes.base_currency);
          displayCurrencyInitialized.current = true;
        } else if (
          !currenciesRes.items.some((c) => c.code === displayCurrency)
        ) {
          setDisplayCurrency(settingsRes.base_currency);
        }
        setTemplates(templatesRes);
        setDashboardLayout(
          layoutRes.widgets && layoutRes.widgets.length > 0
            ? layoutRes.widgets
            : DEFAULT_DASHBOARD_LAYOUT
        );
        if (activeTab === 'history') {
          await fetchPayments(historyMonth);
        }
        hasLoadedOnce.current = true;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить данные с сервера API.';
        setBackendError(message);
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [filters, activeTab, historyMonth, fetchPayments]
  );

  // Dedicated live refresh for currencies so usage counts are never stale
  const refreshCurrencies = useCallback(async () => {
    try {
      const res = await dataClient.getCurrencies();
      setCurrencies(res.items);
      setSettings((prev) => ({
        ...prev,
        base_currency: res.base_currency || prev.base_currency,
        rates_last_updated_at: res.rates_last_updated_at || '',
        rates_last_source: res.rates_last_source || 'manual',
      }));
    } catch {
      // Keep current state if background refresh fails
    }
  }, []);

  // Initial load + Android auto-sync lifecycle (startup & return from background)
  useEffect(() => {
    void loadAll({ filtersOverride: DEFAULT_FILTERS });
    if (isAndroidNative()) {
      autoSyncController.setOnSynced(() => loadAll({ silent: true }));
      const detach = autoSyncController.attachLifecycle();
      void autoSyncController.syncNow({ silent: true });
      return detach;
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically keep Android local charge notifications in sync with SQLite data
  useEffect(() => {
    if (!isAndroidNative() || initialLoading) return;
    void rescheduleBillingNotifications(allSubscriptions, loadNotificationPrefs()).catch(() => {
      // Ignore permission denials during background sync
    });
  }, [allSubscriptions, initialLoading]);

  // Always refetch currencies when opening Settings tab so dependency counts stay fresh
  useEffect(() => {
    if (!hasLoadedOnce.current) return;
    if (activeTab === 'settings') {
      void refreshCurrencies();
    }
  }, [activeTab, refreshCurrencies]);

  // Load payment history on demand when viewing History tab or changing selected month
  useEffect(() => {
    if (activeTab === 'history') {
      void fetchPayments(historyMonth);
    }
  }, [activeTab, historyMonth, fetchPayments]);

  // Re-fetch subscriptions when filters change (debounced for search)
  useEffect(() => {
    if (!hasLoadedOnce.current) return;
    const timer = window.setTimeout(() => {
      void fetchFiltered(filters).catch((err) => {
        setBackendError(
          err instanceof Error ? err.message : 'Ошибка при фильтрации подписок.'
        );
      });
    }, filters.search ? 180 : 0);

    return () => window.clearTimeout(timer);
  }, [filters, fetchFiltered]);

  // Keyboard shortcuts: Cmd/Ctrl+K -> focus search, Escape -> close modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveTab('subscriptions');
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 60);
      } else if (e.key === 'Escape') {
        if (modalOpen) {
          setModalOpen(false);
          setEditingSubscription(null);
        } else if (csvModalOpen) {
          setCsvModalOpen(false);
        } else if (mobileMenuOpen) {
          setMobileMenuOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, csvModalOpen, mobileMenuOpen]);

  const handleOpenAdd = useCallback(() => {
    setEditingSubscription(null);
    setModalOpen(true);
  }, []);

  const handleOpenEdit = useCallback((sub: Subscription) => {
    setEditingSubscription(sub);
    setModalOpen(true);
  }, []);

  const handleSaveSubscription = async (
    payload: SubscriptionPayload,
    editingId?: number
  ) => {
    if (editingId !== undefined) {
      await dataClient.updateSubscription(editingId, payload);
      pushToast('success', 'Подписка обновлена', `«${payload.name}» сохранена.`);
    } else {
      await dataClient.createSubscription(payload);
      pushToast('success', 'Подписка добавлена', `«${payload.name}» добавлена в трекер.`);
    }
    await loadAll({ silent: true });
    autoSyncController.scheduleDebouncedSync();
  };

  const handleToggleStatus = async (sub: Subscription) => {
    try {
      const updated = await dataClient.toggleSubscriptionStatus(sub.id);
      await loadAll({ silent: true });
      autoSyncController.scheduleDebouncedSync();
      pushToast(
        'info',
        updated.status === 'active' ? 'Подписка возобновлена' : 'Подписка на паузе',
        `«${updated.name}»`
      );
    } catch (err) {
      pushToast(
        'error',
        'Не удалось изменить статус',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  const handleMarkPaid = async (sub: Subscription) => {
    try {
      const res = await dataClient.markSubscriptionPaid(sub.id);
      await loadAll({ silent: true });
      autoSyncController.scheduleDebouncedSync();
      if (payments !== null && activeTab !== 'history') {
        void fetchPayments(historyMonth);
      }
      const nextDateLabel = formatFullDate(res.subscription.next_billing_date);
      pushToast(
        res.created ? 'success' : 'info',
        res.created ? 'Платёж отмечен' : 'Платёж уже был отмечен',
        `«${sub.name}» · следующее списание ${nextDateLabel}`
      );
    } catch (err) {
      pushToast(
        'error',
        'Не удалось отметить платёж',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  const handleDeletePayment = async (id: number) => {
    try {
      await dataClient.deletePayment(id);
      await fetchPayments(historyMonth);
      autoSyncController.scheduleDebouncedSync();
      pushToast('success', 'Запись удалена', 'Запись об оплате удалена из истории.');
    } catch (err) {
      pushToast(
        'error',
        'Не удалось удалить запись',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  const handleDeleteSubscription = async (sub: Subscription) => {
    try {
      await dataClient.deleteSubscription(sub.id);
      await loadAll({ silent: true });
      autoSyncController.scheduleDebouncedSync();
      pushToast('success', 'Подписка удалена', `«${sub.name}» удалена из списка.`);
    } catch (err) {
      pushToast(
        'error',
        'Ошибка удаления',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  const handleChangeDisplayCurrency = useCallback((nextCurrency: Currency) => {
    setDisplayCurrency(nextCurrency);
  }, []);

  const handleSaveSettings = async (payload: Partial<AppSettings>) => {
    const prevBase = settings.base_currency;
    await dataClient.updateSettings(payload);
    if (payload.base_currency && payload.base_currency !== prevBase) {
      setDisplayCurrency(payload.base_currency);
    }
    await loadAll({ silent: true });
    autoSyncController.scheduleDebouncedSync();
    pushToast('success', 'Настройки сохранены', 'Данные пересчитаны по новым параметрам.');
  };

  const handleResetDemo = async () => {
    try {
      const res = await dataClient.resetDemo();
      setFilters(DEFAULT_FILTERS);
      await loadAll({ silent: true, filtersOverride: DEFAULT_FILTERS });
      pushToast(
        'success',
        'Демо-данные восстановлены',
        `Загружено записей: ${res.subscriptions_count}.`
      );
    } catch (err) {
      pushToast(
        'error',
        'Не удалось сбросить данные',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  // Currency CRUD & Auto-refresh
  const handleCreateCurrency = async (payload: CurrencyCreatePayload) => {
    const created = await dataClient.createCurrency(payload);
    await loadAll({ silent: true });
    autoSyncController.scheduleDebouncedSync();
    return created;
  };

  const handleUpdateCurrency = async (
    code: string,
    payload: CurrencyUpdatePayload
  ) => {
    const updated = await dataClient.updateCurrency(code, payload);
    await loadAll({ silent: true });
    autoSyncController.scheduleDebouncedSync();
    return updated;
  };

  const handleDeleteCurrency = async (code: string, rebindTemplates = false) => {
    await dataClient.deleteCurrency(code, rebindTemplates);
    const nextFilters =
      filters.currency === code ? { ...filters, currency: '' } : filters;
    if (filters.currency === code) {
      setFilters(nextFilters);
    }
    await loadAll({ silent: true, filtersOverride: nextFilters });
    autoSyncController.scheduleDebouncedSync();
  };

  const handleRefreshRates = async (
    overrideManual = false
  ): Promise<RatesRefreshResponse> => {
    const res = await dataClient.refreshRates(overrideManual);
    await loadAll({ silent: true });
    autoSyncController.scheduleDebouncedSync();
    return res;
  };

  // Template CRUD
  const handleCreateTemplate = async (payload: TemplatePayload) => {
    const created = await dataClient.createTemplate(payload);
    setTemplates((prev) => [...prev, created]);
    const refreshedCurrencies = await dataClient.getCurrencies().catch(() => null);
    if (refreshedCurrencies) setCurrencies(refreshedCurrencies.items);
    autoSyncController.scheduleDebouncedSync();
    return created;
  };

  const handleUpdateTemplate = async (
    id: number,
    payload: Partial<TemplatePayload>
  ) => {
    const updated = await dataClient.updateTemplate(id, payload);
    setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)));
    const refreshedCurrencies = await dataClient.getCurrencies().catch(() => null);
    if (refreshedCurrencies) setCurrencies(refreshedCurrencies.items);
    autoSyncController.scheduleDebouncedSync();
    return updated;
  };

  const handleDeleteTemplate = async (id: number) => {
    await dataClient.deleteTemplate(id);
    setTemplates((prev) => prev.filter((t) => t.id !== id));
    const refreshedCurrencies = await dataClient.getCurrencies().catch(() => null);
    if (refreshedCurrencies) setCurrencies(refreshedCurrencies.items);
    autoSyncController.scheduleDebouncedSync();
  };

  // Overview layout persistence
  const handleSaveLayout = useCallback(
    (nextWidgets: DashboardWidgetConfig[]) => {
      const previous = dashboardLayout;
      setDashboardLayout(nextWidgets);
      void dataClient
        .saveDashboardLayout(nextWidgets)
        .then((res) => {
          if (res.widgets && res.widgets.length > 0) {
            setDashboardLayout(res.widgets);
          }
        })
        .catch((err) => {
          setDashboardLayout(previous);
          pushToast(
            'error',
            'Не удалось сохранить раскладку',
            err instanceof Error ? err.message : undefined
          );
        });
    },
    [dashboardLayout, pushToast]
  );

  const handleResetLayout = useCallback(() => {
    void dataClient
      .resetDashboardLayout()
      .then((res) => {
        setDashboardLayout(
          res.widgets && res.widgets.length > 0 ? res.widgets : DEFAULT_DASHBOARD_LAYOUT
        );
        pushToast('success', 'Раскладка сброшена', 'Возвращён стандартный вид обзора.');
      })
      .catch((err) => {
        pushToast(
          'error',
          'Не удалось сбросить раскладку',
          err instanceof Error ? err.message : undefined
        );
      });
  }, [pushToast]);

  const handleSelectTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    if (tab !== 'overview') {
      setOverviewEditMode(false);
    }
  }, []);

  const handleSelectCategoryCrossFilter = (category: string) => {
    setFilters((prev) => ({
      ...prev,
      category,
      status: 'active',
    }));
    setActiveTab('subscriptions');
  };

  const handleFilterChange = (patch: Partial<SubscriptionFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
  };

  const baseCurrency = summary?.base_currency ?? settings.base_currency;
  const activeDisplayCurrency = currencies.some((c) => c.code === displayCurrency)
    ? displayCurrency
    : baseCurrency;
  const viewFactor = useMemo(() => {
    if (activeDisplayCurrency === baseCurrency) return 1;
    return convertCurrencyLocal(1, baseCurrency, activeDisplayCurrency, settings.exchange_rates);
  }, [activeDisplayCurrency, baseCurrency, settings.exchange_rates]);

  const convertSubForView = useCallback(
    (sub: Subscription): Subscription => {
      if (viewFactor === 1) return sub;
      return {
        ...sub,
        amount_in_base: sub.amount_in_base * viewFactor,
        monthly_equivalent: sub.monthly_equivalent * viewFactor,
        yearly_equivalent: sub.yearly_equivalent * viewFactor,
      };
    },
    [viewFactor]
  );

  const displayAllSubscriptions = useMemo(
    () => (viewFactor === 1 ? allSubscriptions : allSubscriptions.map(convertSubForView)),
    [allSubscriptions, convertSubForView, viewFactor]
  );

  const displayFilteredSubscriptions = useMemo(
    () =>
      viewFactor === 1 ? filteredSubscriptions : filteredSubscriptions.map(convertSubForView),
    [filteredSubscriptions, convertSubForView, viewFactor]
  );

  const displaySummary = useMemo<DashboardSummary | null>(() => {
    if (!summary) return null;
    if (viewFactor === 1) return summary;
    return {
      ...summary,
      base_currency: activeDisplayCurrency,
      monthly_total: summary.monthly_total * viewFactor,
      yearly_total: summary.yearly_total * viewFactor,
      monthly_budget: summary.monthly_budget * viewFactor,
      // Keep exact ratio invariant across preview currency switches!
      budget_usage_pct: summary.budget_usage_pct,
      upcoming_7d_total: summary.upcoming_7d_total * viewFactor,
      overdue_total: summary.overdue_total * viewFactor,
      upcoming_7d_items: summary.upcoming_7d_items.map(convertSubForView),
      upcoming_30d_items: summary.upcoming_30d_items.map(convertSubForView),
      upcoming_90d_items: summary.upcoming_90d_items.map(convertSubForView),
      top_category: summary.top_category
        ? {
            ...summary.top_category,
            monthly_amount: summary.top_category.monthly_amount * viewFactor,
          }
        : null,
      by_category: summary.by_category.map((cat) => ({
        ...cat,
        monthly_amount: cat.monthly_amount * viewFactor,
        yearly_amount:
          cat.yearly_amount !== undefined ? cat.yearly_amount * viewFactor : undefined,
      })),
      forecast_12m: summary.forecast_12m.map((pt) => ({
        ...pt,
        actual_total: pt.actual_total * viewFactor,
        normalized_total: pt.normalized_total * viewFactor,
        cumulative_total: pt.cumulative_total * viewFactor,
      })),
    };
  }, [summary, activeDisplayCurrency, viewFactor, convertSubForView]);

  const activeCount = summary?.active_count ?? allSubscriptions.filter((s) => s.status === 'active').length;
  const overdueCount = summary?.overdue_count ?? 0;
  const realMonthlyTotal = summary?.monthly_total ?? 0;
  const displayMonthlyTotal = displaySummary?.monthly_total ?? 0;
  const displayMonthlyBudget = displaySummary?.monthly_budget ?? settings.monthly_budget * viewFactor;
  const budgetUsagePct = summary?.budget_usage_pct ?? 0;
  const meta = TAB_META[activeTab];

  return (
    <div className="flex min-h-screen w-full text-[#F5F7FA]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        activeCount={activeCount}
        overdueCount={overdueCount}
        monthlyTotal={displayMonthlyTotal}
        monthlyBudget={displayMonthlyBudget}
        budgetUsagePct={budgetUsagePct}
        displayCurrency={activeDisplayCurrency}
        baseCurrency={baseCurrency}
        currencies={currencies}
        onChangeDisplayCurrency={handleChangeDisplayCurrency}
        onAddSubscription={handleOpenAdd}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#0B0D12]/72 backdrop-blur-2xl">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Открыть меню навигации"
                className="macos-btn-secondary flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] lg:hidden"
              >
                <Menu className="h-[18px] w-[18px]" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[19px] font-semibold tracking-tight text-white sm:text-[21px]">
                  {meta.title}
                </h1>
                <p className="hidden truncate text-[12px] text-white/48 sm:block">
                  {meta.subtitle}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <SyncStatusPill onClick={() => void autoSyncController.syncNow({ silent: true })} />
              {activeTab === 'overview' && (
                <button
                  type="button"
                  onClick={() => setOverviewEditMode((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12.5px] font-medium transition-all ${
                    overviewEditMode
                      ? 'bg-[#0A84FF]/20 text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/45 hover:bg-[#0A84FF]/28'
                      : 'macos-btn-secondary'
                  }`}
                >
                  {overviewEditMode ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Готово</span>
                    </>
                  ) : (
                    <>
                      <LayoutGrid className="h-3.5 w-3.5 text-[#64D2FF]" />
                      <span className="hidden sm:inline">Настроить панели</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setCsvModalOpen(true)}
                aria-label="Открыть импорт и экспорт CSV"
                className="macos-btn-secondary hidden items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12.5px] font-medium md:inline-flex"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#64D2FF]" />
                CSV
              </button>

              <button
                type="button"
                onClick={() => void loadAll({ silent: true })}
                disabled={refreshing || initialLoading}
                aria-label="Обновить данные"
                title="Обновить данные"
                className="macos-btn-secondary flex h-[36px] w-[36px] items-center justify-center rounded-[10px] text-white/75 hover:text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleOpenAdd}
                className="macos-btn-primary inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium sm:px-4"
              >
                <Plus className="h-4 w-4" strokeWidth={2.4} />
                <span className="hidden sm:inline">Добавить</span>
              </button>
            </div>
          </div>
        </header>

        {/* Page content */}
        <div className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-6">
          {/* Backend unreachable error banner */}
          {backendError && (
            <div
              role="alert"
              className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#FF453A]/35 bg-[#FF453A]/12 p-4 shadow-[0_8px_24px_rgba(255,69,58,0.12)] sm:flex-row sm:items-center sm:justify-between animate-fade-in"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#FF453A]" />
                <div>
                  <p className="text-[13.5px] font-semibold text-white">
                    Ошибка связи с сервером
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-white/75">{backendError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-[#FF453A] px-4 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-[#ff5e54]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Повторить
              </button>
            </div>
          )}

          {/* Overview Tab */}
          {activeTab === 'overview' &&
            (initialLoading ? (
              <DashboardSkeleton />
            ) : displaySummary ? (
              <OverviewBuilder
                summary={displaySummary}
                currencies={currencies}
                editMode={overviewEditMode}
                layout={dashboardLayout}
                onChangeLayout={handleSaveLayout}
                onResetLayout={handleResetLayout}
                onExitEditMode={() => setOverviewEditMode(false)}
                onSelectCategory={handleSelectCategoryCrossFilter}
                onOpenUpcoming={() => handleSelectTab('calendar')}
                onEditSubscription={handleOpenEdit}
                onMarkPaid={handleMarkPaid}
              />
            ) : null)}

          {/* Subscriptions Tab */}
          {activeTab === 'subscriptions' &&
            (initialLoading ? (
              <TableSkeleton />
            ) : (
              <SubscriptionTable
                items={displayFilteredSubscriptions}
                total={filteredTotal}
                baseCurrency={activeDisplayCurrency}
                currencies={currencies}
                filters={filters}
                loading={tableLoading}
                searchInputRef={searchInputRef}
                onChangeFilters={handleFilterChange}
                onResetFilters={handleResetFilters}
                onAdd={handleOpenAdd}
                onEdit={handleOpenEdit}
                onToggleStatus={handleToggleStatus}
                onMarkPaid={handleMarkPaid}
                onDelete={handleDeleteSubscription}
              />
            ))}

          {/* Calendar Tab */}
          {activeTab === 'calendar' &&
            (initialLoading ? (
              <TableSkeleton />
            ) : (
              <CalendarView
                subscriptions={displayAllSubscriptions}
                baseCurrency={activeDisplayCurrency}
                currencies={currencies}
                onEdit={handleOpenEdit}
                onAdd={handleOpenAdd}
                onMarkPaid={handleMarkPaid}
              />
            ))}

          {/* History Tab */}
          {activeTab === 'history' &&
            (paymentsLoading && !payments ? (
              <TableSkeleton />
            ) : (
              <HistoryView
                history={payments}
                currencies={currencies}
                selectedMonth={historyMonth}
                loading={paymentsLoading}
                onChangeMonth={setHistoryMonth}
                onDeletePayment={handleDeletePayment}
                onGoToSubscriptions={() => handleSelectTab('subscriptions')}
              />
            ))}

          {/* CSV Tab */}
          {activeTab === 'csv' && (
            <CsvModal
              asModal={false}
              onImported={async () => {
                await loadAll({ silent: true });
              }}
              onNotify={pushToast}
            />
          )}

          {/* Settings Tab */}
          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              currencies={currencies}
              templates={templates}
              subscriptions={allSubscriptions}
              monthlyTotal={realMonthlyTotal}
              subscriptionsCount={allSubscriptions.length}
              onSave={handleSaveSettings}
              onResetDemo={handleResetDemo}
              onCreateCurrency={handleCreateCurrency}
              onUpdateCurrency={handleUpdateCurrency}
              onDeleteCurrency={handleDeleteCurrency}
              onRefreshRates={handleRefreshRates}
              onCreateTemplate={handleCreateTemplate}
              onUpdateTemplate={handleUpdateTemplate}
              onDeleteTemplate={handleDeleteTemplate}
              onNotify={pushToast}
              onDataChanged={() => loadAll({ silent: true })}
            />
          )}
        </div>
      </main>

      <MobileBottomNav
        activeTab={activeTab}
        overdueCount={overdueCount}
        onSelectTab={handleSelectTab}
      />

      {/* Add / Edit Subscription Modal */}
      <SubscriptionModal
        open={modalOpen}
        editing={editingSubscription}
        baseCurrency={baseCurrency}
        currencies={currencies}
        exchangeRates={settings.exchange_rates}
        templates={templates}
        onClose={() => {
          setModalOpen(false);
          setEditingSubscription(null);
        }}
        onSubmit={handleSaveSubscription}
        onCreateTemplate={handleCreateTemplate}
        onUpdateTemplate={handleUpdateTemplate}
        onDeleteTemplate={handleDeleteTemplate}
        onNotify={pushToast}
      />

      {/* Quick CSV Modal */}
      <CsvModal
        asModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        onImported={async () => {
          await loadAll({ silent: true });
        }}
        onNotify={pushToast}
      />

      {/* Notifications */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
