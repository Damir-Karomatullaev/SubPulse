import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  Coins,
  Database,
  Globe,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { dataClient } from '../data';
import type {
  AppSettings,
  Currency,
  CurrencyCreatePayload,
  CurrencyItem,
  CurrencyUpdatePayload,
  RatesRefreshResponse,
  SubscriptionTemplate,
  TemplatePayload,
  ToastItem,
} from '../types';
import {
  getCurrencyMetaFromIntl,
  searchCurrencyCatalog,
  type ResolvedCurrencyMeta,
} from '../utils/currencyLookup';
import {
  SUGGESTED_CURRENCIES,
  buildCurrencySymbolMap,
  convertCurrencyLocal,
  formatDateTimeRu,
  formatMoney,
  getCurrencySymbol,
} from '../utils/format';
import { NotificationsPanel } from './NotificationsPanel';
import { SyncPanel } from './SyncPanel';
import { TemplatesManager } from './TemplatesManager';

interface SettingsViewProps {
  settings: AppSettings;
  currencies: CurrencyItem[];
  templates: SubscriptionTemplate[];
  subscriptions?: import('../types').Subscription[];
  monthlyTotal: number;
  subscriptionsCount: number;
  onSave: (payload: Partial<AppSettings>) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onCreateCurrency: (payload: CurrencyCreatePayload) => Promise<CurrencyItem>;
  onUpdateCurrency: (
    code: string,
    payload: CurrencyUpdatePayload
  ) => Promise<CurrencyItem>;
  onDeleteCurrency: (code: string, rebindTemplates?: boolean) => Promise<void>;
  onRefreshRates: (overrideManual?: boolean) => Promise<RatesRefreshResponse>;
  onCreateTemplate: (payload: TemplatePayload) => Promise<SubscriptionTemplate>;
  onUpdateTemplate: (
    id: number,
    payload: Partial<TemplatePayload>
  ) => Promise<SubscriptionTemplate>;
  onDeleteTemplate: (id: number) => Promise<void>;
  onNotify: (type: ToastItem['type'], title: string, description?: string) => void;
  onDataChanged?: () => Promise<void> | void;
}

interface CurrencyRowDraft {
  name: string;
  symbol: string;
  rate_to_base: string;
  is_manual: boolean;
}

function formatSourceLabel(source?: string): string {
  const s = (source || '').trim();
  if (!s || s === 'manual' || s === 'seed' || s === 'Вручную') return 'Вручную';
  return s;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  currencies,
  templates,
  subscriptions = [],
  monthlyTotal,
  subscriptionsCount,
  onSave,
  onResetDemo,
  onCreateCurrency,
  onUpdateCurrency,
  onDeleteCurrency,
  onRefreshRates,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onNotify,
  onDataChanged,
}) => {
  const [baseCurrency, setBaseCurrency] = useState<Currency>(settings.base_currency);
  const [budgetInput, setBudgetInput] = useState(String(settings.monthly_budget));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  // Currencies & auto-refresh state
  const [rowDrafts, setRowDrafts] = useState<Record<string, CurrencyRowDraft>>({});
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [refreshingRates, setRefreshingRates] = useState(false);
  const [overrideManual, setOverrideManual] = useState(false);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const [ratesInfo, setRatesInfo] = useState<string | null>(null);

  // Add currency inline form state
  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newSymbol, setNewSymbol] = useState('');
  const [newRate, setNewRate] = useState('');
  const [newIsManual, setNewIsManual] = useState(false);
  const [creatingCurrency, setCreatingCurrency] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [lookingUpRate, setLookingUpRate] = useState(false);
  const [lookupHint, setLookupHint] = useState<{
    tone: 'success' | 'warning' | 'info';
    text: string;
  } | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [activeOptionIdx, setActiveOptionIdx] = useState(0);
  const lookupReqIdRef = useRef(0);
  const lastAutoLookupCodeRef = useRef('');
  const codeInputWrapRef = useRef<HTMLDivElement>(null);

  const symbolMap = useMemo(() => buildCurrencySymbolMap(currencies), [currencies]);

  useEffect(() => {
    setBaseCurrency(settings.base_currency);
    setBudgetInput(String(settings.monthly_budget));
  }, [settings]);

  useEffect(() => {
    const nextDrafts: Record<string, CurrencyRowDraft> = {};
    for (const item of currencies) {
      nextDrafts[item.code] = {
        name: item.name,
        symbol: item.symbol,
        rate_to_base: item.is_base ? '1' : String(Number(item.rate_to_base.toFixed(6))),
        is_manual: Boolean(item.is_manual),
      };
    }
    setRowDrafts(nextDrafts);
  }, [currencies]);

  const parsedBudget = Math.max(0, Number(budgetInput.replace(',', '.')) || 0);
  const isChangingBase = baseCurrency !== settings.base_currency;
  const suggestedConvertedBudget = useMemo(() => {
    if (!isChangingBase) return settings.monthly_budget;
    const raw = convertCurrencyLocal(
      settings.monthly_budget,
      settings.base_currency,
      baseCurrency,
      settings.exchange_rates
    );
    return raw >= 100 ? Math.round(raw) : Number(raw.toFixed(2));
  }, [
    isChangingBase,
    settings.monthly_budget,
    settings.base_currency,
    settings.exchange_rates,
    baseCurrency,
  ]);
  const previewMonthlyTotal = isChangingBase
    ? convertCurrencyLocal(
        monthlyTotal,
        settings.base_currency,
        baseCurrency,
        settings.exchange_rates
      )
    : monthlyTotal;

  const previewPct =
    parsedBudget > 0 ? Math.min(999, (previewMonthlyTotal / parsedBudget) * 100) : 0;
  const previewTone =
    previewPct >= 100 ? '#FF453A' : previewPct >= 80 ? '#FF9F0A' : '#30D158';

  const existingCodes = useMemo(
    () => new Set(currencies.map((c) => c.code.toUpperCase())),
    [currencies]
  );

  const availableSuggestions = useMemo(
    () => SUGGESTED_CURRENCIES.filter((s) => !existingCodes.has(s.code)),
    [existingCodes]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedBudget < 0 || !Number.isFinite(parsedBudget)) {
      setError('Бюджет не может быть отрицательным.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSave({
        base_currency: baseCurrency,
        monthly_budget: parsedBudget,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить настройки.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetConfirm = async () => {
    setResetting(true);
    try {
      await onResetDemo();
      setConfirmResetOpen(false);
    } finally {
      setResetting(false);
    }
  };

  const isRowDirty = (item: CurrencyItem): boolean => {
    const draft = rowDrafts[item.code];
    if (!draft) return false;
    const rateNum = Number(draft.rate_to_base.replace(',', '.'));
    const rateChanged =
      !item.is_base &&
      Number.isFinite(rateNum) &&
      Math.abs(rateNum - item.rate_to_base) > 1e-6;
    return (
      draft.name.trim() !== item.name ||
      draft.symbol.trim() !== item.symbol ||
      Boolean(draft.is_manual) !== Boolean(item.is_manual) ||
      rateChanged
    );
  };

  const handleSaveRow = async (item: CurrencyItem) => {
    const draft = rowDrafts[item.code];
    if (!draft) return;

    const trimmedName = draft.name.trim();
    const trimmedSymbol = draft.symbol.trim();
    const parsedRate = item.is_base
      ? 1
      : Number(draft.rate_to_base.replace(',', '.').trim());

    if (!trimmedName || !trimmedSymbol) {
      setRatesError(`Укажите название и символ для валюты ${item.code}.`);
      return;
    }
    if (!item.is_base && (!Number.isFinite(parsedRate) || parsedRate <= 0)) {
      setRatesError(`Курс для ${item.code} должен быть положительным числом.`);
      return;
    }

    setRatesError(null);
    setSavingCode(item.code);
    try {
      const payload: CurrencyUpdatePayload = {
        name: trimmedName,
        symbol: trimmedSymbol,
        is_manual: item.is_base ? false : draft.is_manual,
      };
      if (!item.is_base) {
        payload.rate_to_base = parsedRate;
      }
      await onUpdateCurrency(item.code, payload);
      onNotify('success', `Валюта ${item.code} обновлена`, 'Курсы и суммы пересчитаны.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось обновить валюту.';
      setRatesError(msg);
      onNotify('error', `Ошибка обновления ${item.code}`, msg);
    } finally {
      setSavingCode(null);
    }
  };

  const handleToggleManual = async (item: CurrencyItem) => {
    if (item.is_base) return;
    const nextManual = !item.is_manual;
    setRowDrafts((prev) => ({
      ...prev,
      [item.code]: {
        ...(prev[item.code] ?? {
          name: item.name,
          symbol: item.symbol,
          rate_to_base: String(item.rate_to_base),
          is_manual: item.is_manual,
        }),
        is_manual: nextManual,
      },
    }));
    setSavingCode(item.code);
    setRatesError(null);
    try {
      await onUpdateCurrency(item.code, { is_manual: nextManual });
      onNotify(
        'info',
        nextManual ? `${item.code}: курс зафиксирован` : `${item.code}: автообновление включено`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось изменить режим курса.';
      setRatesError(msg);
    } finally {
      setSavingCode(null);
    }
  };

  const handleDeleteRow = async (item: CurrencyItem, rebindTemplates = false) => {
    setDeletingCode(item.code);
    setRatesError(null);
    try {
      await onDeleteCurrency(item.code, rebindTemplates);
      setConfirmDeleteCode(null);
      onNotify(
        'success',
        `Валюта ${item.code} удалена`,
        rebindTemplates && item.templates_count > 0
          ? `Шаблоны (${item.templates_count}) перепривязаны на ${settings.base_currency}.`
          : undefined
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось удалить валюту.';
      setRatesError(msg);
      onNotify('error', `Не удалось удалить ${item.code}`, msg);
    } finally {
      setDeletingCode(null);
    }
  };

  const handleRefreshRatesClick = async () => {
    setRefreshingRates(true);
    setRatesError(null);
    setRatesInfo(null);
    try {
      const res = await onRefreshRates(overrideManual);
      const parts: string[] = [];
      if (res.updated.length > 0) {
        parts.push(`обновлено: ${res.updated.join(', ')}`);
      }
      if (res.skipped_manual.length > 0) {
        parts.push(`пропущено (фикс.): ${res.skipped_manual.join(', ')}`);
      }
      if (res.missing.length > 0) {
        parts.push(`не найдено в источнике: ${res.missing.join(', ')}`);
      }
      const summaryText = parts.length > 0 ? parts.join(' · ') : 'Все курсы актуальны.';
      setRatesInfo(`Источник: ${formatSourceLabel(res.source)} · ${summaryText}`);
      onNotify('success', 'Курсы валют обновлены', summaryText);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Не удалось связаться с сервисом курсов.';
      setRatesError(
        `${msg} Приложение продолжает работать на ранее сохранённых локальных курсах.`
      );
      onNotify('error', 'Ошибка обновления курсов', 'Используются сохранённые значения.');
    } finally {
      setRefreshingRates(false);
    }
  };

  // Close currency autocomplete dropdown when clicking outside
  useEffect(() => {
    if (!catalogOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        codeInputWrapRef.current &&
        !codeInputWrapRef.current.contains(e.target as Node)
      ) {
        setCatalogOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [catalogOpen]);

  const catalogMatches = useMemo(() => {
    return searchCurrencyCatalog(newCode, existingCodes, 8);
  }, [newCode, existingCodes]);

  const autofillCurrency = useCallback(
    async (rawInput: string, opts?: { force?: boolean; fallbackRate?: number }) => {
      const code = rawInput.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) {
        if (opts?.force) {
          setAddError('Введите 3-буквенный ISO-код валюты (например, UZS, AMD, PLN, THB, CNY).');
        }
        return;
      }

      if (!opts?.force && existingCodes.has(code)) {
        setLookupHint({
          tone: 'warning',
          text: `Валюта ${code} уже добавлена в список.`,
        });
        return;
      }

      setAddError(null);
      setNewCode(code);
      lastAutoLookupCodeRef.current = code;

      // 1. Instant local metadata from Intl.DisplayNames & Intl.NumberFormat
      const meta = getCurrencyMetaFromIntl(code);
      if (meta.name) setNewName(meta.name);
      setNewSymbol(meta.hasDistinctSymbol ? meta.symbol : code);

      // 2. Fetch live rate from backend API (open.er-api.com -> fallback)
      const reqId = ++lookupReqIdRef.current;
      setLookingUpRate(true);
      setLookupHint({
        tone: 'info',
        text: meta.name
          ? `Найдено «${meta.name}». Запрашиваем курс к ${settings.base_currency}...`
          : `Запрашиваем курс ${code} к ${settings.base_currency}...`,
      });

      try {
        const res = await dataClient.lookupCurrencyRate(code);
        if (reqId !== lookupReqIdRef.current) return;
        const formattedRate = String(Number(res.rate_to_base.toFixed(6)));
        setNewRate(formattedRate);
        setLookupHint({
          tone: 'success',
          text: `Автозаполнено: 1 ${code} = ${formattedRate} ${res.base_currency} · источник: ${formatSourceLabel(res.source)}`,
        });
      } catch (err) {
        if (reqId !== lookupReqIdRef.current) return;
        if (typeof opts?.fallbackRate === 'number' && opts.fallbackRate > 0) {
          const approx = String(
            Number(opts.fallbackRate.toFixed(opts.fallbackRate < 1 ? 4 : 2))
          );
          setNewRate((prev) => prev || approx);
        }
        const errMsg =
          err instanceof Error ? err.message : 'Сервис курсов недоступен.';
        setLookupHint({
          tone: 'warning',
          text: `Не удалось получить курс (${errMsg}). Название и символ заполнены — введите курс вручную.`,
        });
      } finally {
        if (reqId === lookupReqIdRef.current) {
          setLookingUpRate(false);
        }
      }
    },
    [existingCodes, settings.base_currency]
  );

  // Auto-trigger autofill when user types exactly 3 valid Latin letters
  useEffect(() => {
    if (!addOpen) return;
    const cleaned = newCode.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cleaned)) {
      lastAutoLookupCodeRef.current = '';
      return;
    }
    if (cleaned === lastAutoLookupCodeRef.current) return;
    if (existingCodes.has(cleaned)) return;

    const timer = window.setTimeout(() => {
      void autofillCurrency(cleaned);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [addOpen, newCode, existingCodes, autofillCurrency]);

  const applySuggestion = (s: (typeof SUGGESTED_CURRENCIES)[number]) => {
    const approxInBase =
      settings.base_currency === 'RUB'
        ? s.approxRateRub
        : convertCurrencyLocal(
            s.approxRateRub,
            'RUB',
            settings.base_currency,
            settings.exchange_rates
          );
    setCatalogOpen(false);
    setNewCode(s.code);
    setNewName(getCurrencyMetaFromIntl(s.code).name || s.name);
    setNewSymbol(s.symbol || s.code);
    setNewRate(String(Number(approxInBase.toFixed(approxInBase < 1 ? 4 : 2))));
    setAddError(null);
    void autofillCurrency(s.code, { force: true, fallbackRate: approxInBase });
  };

  const selectCatalogCurrency = (item: ResolvedCurrencyMeta) => {
    setCatalogOpen(false);
    setNewCode(item.code);
    setNewName(item.name);
    setNewSymbol(item.hasDistinctSymbol ? item.symbol : item.code);
    setAddError(null);
    void autofillCurrency(item.code, { force: true });
  };

  const resetAddForm = () => {
    lookupReqIdRef.current += 1;
    lastAutoLookupCodeRef.current = '';
    setNewCode('');
    setNewName('');
    setNewSymbol('');
    setNewRate('');
    setNewIsManual(false);
    setAddError(null);
    setLookupHint(null);
    setLookingUpRate(false);
    setCatalogOpen(false);
  };

  const handleAddCurrency = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = newCode.trim().toUpperCase();
    const meta = /^[A-Z]{3}$/.test(code) ? getCurrencyMetaFromIntl(code) : null;
    const name = newName.trim() || meta?.name || '';
    // If no distinct symbol was entered or available, silently use the ISO code
    const symbol = newSymbol.trim() || code;
    const parsedRate = Number(newRate.replace(',', '.').trim());

    if (!/^[A-Z0-9]{2,8}$/.test(code)) {
      setAddError('Код валюты: от 2 до 8 латинских букв/цифр (например, UZS, AMD, KZT).');
      return;
    }
    if (existingCodes.has(code)) {
      setAddError(`Валюта ${code} уже добавлена.`);
      return;
    }
    if (!name) {
      setAddError('Укажите название валюты (или нажмите «Заполнить»).');
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setAddError(`Укажите положительный курс: сколько ${settings.base_currency} за 1 ${code}.`);
      return;
    }

    setAddError(null);
    setCreatingCurrency(true);
    try {
      await onCreateCurrency({
        code,
        name,
        symbol,
        rate_to_base: parsedRate,
        is_manual: newIsManual,
        sort_order: currencies.length + 1,
      });
      onNotify(
        'success',
        `Валюта ${code} добавлена`,
        `1 ${code} = ${parsedRate} ${settings.base_currency}`
      );
      resetAddForm();
      setAddOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось добавить валюту.';
      setAddError(msg);
      onNotify('error', 'Ошибка добавления валюты', msg);
    } finally {
      setCreatingCurrency(false);
    }
  };

  const currencyChoices =
    currencies.length > 0
      ? currencies
      : [
          {
            code: 'RUB',
            name: 'Российский рубль',
            symbol: '₽',
            rate_to_base: 1,
            is_manual: false,
            sort_order: 0,
            subscriptions_count: 0,
            templates_count: 0,
            is_base: true,
            created_at: '',
            updated_at: '',
          },
          {
            code: 'USD',
            name: 'Доллар США',
            symbol: '$',
            rate_to_base: settings.exchange_rates.USD ?? 92,
            is_manual: false,
            sort_order: 1,
            subscriptions_count: 0,
            templates_count: 0,
            is_base: false,
            created_at: '',
            updated_at: '',
          },
          {
            code: 'EUR',
            name: 'Евро',
            symbol: '€',
            rate_to_base: settings.exchange_rates.EUR ?? 100,
            is_manual: false,
            sort_order: 2,
            subscriptions_count: 0,
            templates_count: 0,
            is_base: false,
            created_at: '',
            updated_at: '',
          },
        ];

  return (
    <div className="max-w-4xl space-y-5 animate-fade-in">
      {/* Main Settings Form: Base Currency & Budget */}
      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-6 space-y-6">
        <div>
          <h2 className="text-[16px] font-semibold text-white">Базовая валюта и бюджет</h2>
          <p className="mt-0.5 text-[12.5px] text-white/50">
            Эти параметры управляют отображением всех сумм и индикаторов месячного лимита.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-4 py-2.5 text-[12.5px] text-[#FF8982]">
            {error}
          </div>
        )}

        {/* Dynamic base currency selector grid */}
        <div>
          <span className="mb-2 block text-[12.5px] font-medium text-white/75">
            Базовая валюта
          </span>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {currencyChoices.map((cur) => {
              const active = baseCurrency === cur.code;
              return (
                <button
                  key={cur.code}
                  type="button"
                  onClick={() => setBaseCurrency(cur.code)}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition-all ${
                    active
                      ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white shadow-[0_0_0_1px_rgba(10,132,255,0.2)]'
                      : 'border-white/[0.08] bg-white/[0.025] text-white/70 hover:border-white/[0.16] hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold">{cur.code}</div>
                    <div className="truncate text-[11px] text-white/50">{cur.name}</div>
                  </div>
                  <span
                    className={`flex h-8 min-w-[2rem] shrink-0 items-center justify-center rounded-lg px-1.5 text-[14px] font-semibold ${
                      active ? 'bg-[#0A84FF]/25 text-[#64D2FF]' : 'bg-white/[0.06] text-white/60'
                    }`}
                  >
                    {cur.symbol || getCurrencySymbol(cur.code, currencies)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Monthly budget input with live preview */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="settings-budget"
              className="mb-1.5 block text-[12.5px] font-medium text-white/75"
            >
              Месячный бюджет ({baseCurrency})
            </label>
            <input
              id="settings-budget"
              type="text"
              inputMode="decimal"
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              className="glass-input tabular w-full rounded-[11px] px-3.5 py-2.5 text-[14px]"
              placeholder="15000"
            />
            {isChangingBase ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0A84FF]/30 bg-[#0A84FF]/10 px-3 py-2 text-[11.5px] text-[#9ED2FF]">
                <span className="tabular">
                  Пересчитать из {settings.base_currency} в {baseCurrency}?{' '}
                  <strong className="text-white">
                    {formatMoney(suggestedConvertedBudget, baseCurrency, undefined, symbolMap)}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setBudgetInput(String(suggestedConvertedBudget))}
                  className="rounded-lg bg-[#0A84FF] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#1b90ff]"
                >
                  Пересчитать
                </button>
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-white/45">
                Задаётся в текущей базовой валюте ({getCurrencySymbol(settings.base_currency, currencies)}).
              </p>
            )}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-white/55">Предпросмотр загрузки</span>
              <span className="tabular font-semibold" style={{ color: previewTone }}>
                {parsedBudget > 0 ? `${Math.round(previewPct)}%` : 'Без лимита'}
              </span>
            </div>
            <div className="tabular mt-1.5 text-[14px] font-semibold text-white">
              {formatMoney(previewMonthlyTotal, baseCurrency, undefined, symbolMap)}
              <span className="ml-1.5 text-[11.5px] font-normal text-white/45">
                из {formatMoney(parsedBudget, baseCurrency, undefined, symbolMap)}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.max(0, previewPct))}%`,
                  backgroundColor: previewTone,
                }}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-white/[0.07] pt-4">
          <button
            type="submit"
            disabled={saving}
            className="macos-btn-primary inline-flex items-center gap-2 rounded-[11px] px-5 py-2.5 text-[13px] font-medium disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Сохранить настройки
          </button>
        </div>
      </form>

      {/* Currencies & Auto-Refresh Rates Section */}
      <section className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/25">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-semibold text-white">Валюты и курсы</h3>
              <p className="mt-0.5 text-[12px] text-white/50">
                Курсы указаны относительно базовой валюты <strong className="text-white/80">{settings.base_currency}</strong> (сколько {settings.base_currency} за 1 ед. валюты).
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-0.5 font-medium text-white/75 ring-1 ring-inset ring-white/[0.09]">
                  <Globe className="h-3 w-3 text-[#64D2FF]" />
                  {formatSourceLabel(settings.rates_last_source)}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-0.5 text-white/55 ring-1 ring-inset ring-white/[0.08]">
                  <Clock className="h-3 w-3" />
                  <span className="tabular">
                    {settings.rates_last_updated_at
                      ? formatDateTimeRu(settings.rates_last_updated_at)
                      : 'Ещё не обновлялись'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center lg:flex-col lg:items-end">
            <button
              type="button"
              disabled={refreshingRates}
              onClick={() => void handleRefreshRatesClick()}
              className="macos-btn-primary inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingRates ? 'animate-spin' : ''}`} />
              {refreshingRates ? 'Обновление...' : 'Обновить курсы'}
            </button>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-white/60 hover:text-white/85">
              <input
                type="checkbox"
                checked={overrideManual}
                onChange={(e) => setOverrideManual(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-white/20 bg-black/40 accent-[#0A84FF]"
              />
              Перезаписать фиксированные
            </label>
          </div>
        </div>

        {ratesError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-3.5 py-2.5 text-[12.5px] text-[#FF9B95]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF453A]" />
            <span>{ratesError}</span>
          </div>
        )}

        {ratesInfo && !ratesError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#30D158]/30 bg-[#30D158]/10 px-3.5 py-2.5 text-[12px] text-[#8CEB9F]">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#30D158]" />
            <span>{ratesInfo}</span>
          </div>
        )}

        {/* Currency rows */}
        <div className="space-y-2">
          <div className="hidden grid-cols-12 gap-2 px-3 text-[10.5px] font-medium uppercase tracking-wider text-white/38 md:grid">
            <div className="col-span-2">Код и использование</div>
            <div className="col-span-3">Название</div>
            <div className="col-span-1">Символ</div>
            <div className="col-span-2">Курс к {settings.base_currency}</div>
            <div className="col-span-2">Режим</div>
            <div className="col-span-2 text-right">Действия</div>
          </div>

          {currencyChoices.map((item) => {
            const draft = rowDrafts[item.code] ?? {
              name: item.name,
              symbol: item.symbol,
              rate_to_base: item.is_base ? '1' : String(item.rate_to_base),
              is_manual: item.is_manual,
            };
            const dirty = isRowDirty(item);
            const hasSubs = item.subscriptions_count > 0;
            const hasTemplatesOnly = !item.is_base && !hasSubs && item.templates_count > 0;
            const deleteDisabled = item.is_base || hasSubs;
            const deleteTooltip = item.is_base
              ? 'Нельзя удалить базовую валюту — сначала выберите другую базовую валюту'
              : hasSubs
                ? `Нельзя удалить: используется в ${item.subscriptions_count} подп.${
                    item.templates_count > 0 ? ` и ${item.templates_count} шабл.` : ''
                  }. Сначала удалите или переведите подписки в другую валюту.`
                : hasTemplatesOnly
                  ? `Используется в ${item.templates_count} шабл. — можно перепривязать на ${settings.base_currency} и удалить`
                  : `Удалить ${item.code}`;
            const isSaving = savingCode === item.code;
            const isDeleting = deletingCode === item.code;
            const isConfirmingDel = confirmDeleteCode === item.code;

            return (
              <div
                key={item.code}
                className="grid grid-cols-1 gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 transition-colors hover:border-white/[0.13] md:grid-cols-12 md:items-center md:gap-2"
              >
                {/* Code & usage */}
                <div className="flex items-center justify-between gap-2 md:col-span-2 md:flex-col md:items-start md:gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold text-white">
                      {item.code}
                    </span>
                    {item.is_base && (
                      <span className="rounded-md bg-[#0A84FF]/20 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-[#64D2FF]">
                        Базовая
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="tabular rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-white/55">
                      {item.subscriptions_count} подп.
                    </span>
                    {item.templates_count > 0 && (
                      <span className="tabular rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] text-white/45">
                        {item.templates_count} шабл.
                      </span>
                    )}
                  </div>
                </div>

                {/* Name */}
                <div className="md:col-span-3">
                  <label className="mb-1 block text-[10.5px] text-white/45 md:hidden">
                    Название
                  </label>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) =>
                      setRowDrafts((prev) => ({
                        ...prev,
                        [item.code]: { ...draft, name: e.target.value },
                      }))
                    }
                    className="glass-input w-full rounded-[9px] px-2.5 py-1.5 text-[12.5px]"
                  />
                </div>

                {/* Symbol */}
                <div className="md:col-span-1">
                  <label className="mb-1 block text-[10.5px] text-white/45 md:hidden">
                    Символ
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={draft.symbol}
                    onChange={(e) =>
                      setRowDrafts((prev) => ({
                        ...prev,
                        [item.code]: { ...draft, symbol: e.target.value },
                      }))
                    }
                    className="glass-input w-full rounded-[9px] px-2 py-1.5 text-center text-[12.5px]"
                  />
                </div>

                {/* Rate */}
                <div className="md:col-span-2">
                  <label className="mb-1 block text-[10.5px] text-white/45 md:hidden">
                    Курс к {settings.base_currency}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={item.is_base}
                    value={item.is_base ? '1.0' : draft.rate_to_base}
                    onChange={(e) =>
                      setRowDrafts((prev) => ({
                        ...prev,
                        [item.code]: { ...draft, rate_to_base: e.target.value },
                      }))
                    }
                    className="glass-input tabular w-full rounded-[9px] px-2.5 py-1.5 text-[12.5px] disabled:opacity-55"
                  />
                </div>

                {/* Manual pill */}
                <div className="md:col-span-2">
                  {item.is_base ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] text-white/40">
                      Эталон
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleToggleManual(item)}
                      title={
                        item.is_manual
                          ? 'Курс зафиксирован вручную (не перезаписывается при автообновлении)'
                          : 'Автообновление включено'
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        item.is_manual
                          ? 'bg-[#FF9F0A]/18 text-[#FFB340] ring-1 ring-inset ring-[#FF9F0A]/30'
                          : 'bg-white/[0.06] text-white/55 hover:bg-white/[0.11] hover:text-white/85'
                      }`}
                    >
                      <Lock className="h-3 w-3" />
                      {item.is_manual ? 'Фикс.' : 'Авто'}
                    </button>
                  )}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-end gap-1.5 md:col-span-2">
                  {isConfirmingDel ? (
                    <>
                      {hasTemplatesOnly && (
                        <span className="w-full text-right text-[10.5px] leading-snug text-[#FFB340]">
                          Перепривязать {item.templates_count} шабл. на {settings.base_currency}?
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCode(null)}
                        className="rounded-lg px-2 py-1 text-[11px] text-white/65 hover:bg-white/10 hover:text-white"
                      >
                        Нет
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteRow(item, hasTemplatesOnly)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#FF453A] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#ff5e54] disabled:opacity-55"
                      >
                        {isDeleting && <Loader2 className="h-3 w-3 animate-spin" />}
                        {hasTemplatesOnly ? 'Перепривязать' : 'Удалить'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={!dirty || isSaving}
                        onClick={() => void handleSaveRow(item)}
                        title={dirty ? `Сохранить ${item.code}` : 'Нет изменений'}
                        aria-label={`Сохранить ${item.code}`}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition-all ${
                          dirty
                            ? 'bg-[#0A84FF] text-white hover:bg-[#1b90ff]'
                            : 'bg-white/[0.05] text-white/30 cursor-default'
                        } disabled:opacity-60`}
                      >
                        {isSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline md:hidden lg:inline">Сохр.</span>
                      </button>

                      <span title={deleteTooltip} className="inline-flex">
                        <button
                          type="button"
                          disabled={deleteDisabled || isDeleting}
                          onClick={() => setConfirmDeleteCode(item.code)}
                          aria-label={deleteTooltip}
                          className="rounded-lg p-1.5 text-white/45 transition-colors hover:bg-[#FF453A]/15 hover:text-[#FF453A] disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-white/45"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Add currency button / inline form */}
        <div className="pt-1">
          {!addOpen ? (
            <button
              type="button"
              onClick={() => {
                setAddOpen(true);
                setAddError(null);
              }}
              className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium"
            >
              <Plus className="h-4 w-4 text-[#64D2FF]" />
              Добавить валюту
            </button>
          ) : (
            <form
              onSubmit={handleAddCurrency}
              className="animate-fade-in space-y-4 rounded-2xl border border-[#0A84FF]/30 bg-[#0A84FF]/[0.06] p-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-[13.5px] font-semibold text-white">Новая валюта</h4>
                  <p className="mt-0.5 text-[11px] text-white/48">
                    Введите ISO-код (UZS, AMD, PLN, THB) или начните поиск по русскому названию — данные и курс подставятся автоматически.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    resetAddForm();
                    setAddOpen(false);
                  }}
                  className="rounded-lg p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  aria-label="Закрыть форму валюты"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {availableSuggestions.length > 0 && (
                <div>
                  <span className="mb-1.5 block text-[11px] font-medium text-white/50">
                    Быстрый выбор
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {availableSuggestions.map((s) => (
                      <button
                        key={s.code}
                        type="button"
                        onClick={() => applySuggestion(s)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11.5px] font-medium text-white/80 transition-colors hover:border-[#0A84FF]/50 hover:bg-[#0A84FF]/15 hover:text-white"
                      >
                        <span className="text-[#64D2FF]">{s.symbol}</span>
                        {s.code}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {addError && (
                <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-3 py-2 text-[12px] text-[#FF8982]">
                  {addError}
                </div>
              )}

              {/* Searchable ISO / Russian Name Combobox + Autofill button */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div ref={codeInputWrapRef} className="relative sm:col-span-5">
                  <label
                    htmlFor="new-currency-code"
                    className="mb-1 block text-[11px] font-medium text-white/60"
                  >
                    Код ISO или поиск по названию *
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
                      <input
                        id="new-currency-code"
                        type="text"
                        autoComplete="off"
                        value={newCode}
                        onFocus={() => setCatalogOpen(true)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          // Uppercase only when pure ASCII letters/digits so Russian search reads naturally
                          const nextVal = /^[a-zA-Z0-9\s]*$/.test(raw)
                            ? raw.toUpperCase()
                            : raw;
                          setNewCode(nextVal);
                          setCatalogOpen(true);
                          setActiveOptionIdx(0);
                          setAddError(null);
                          if (nextVal.trim().toUpperCase() !== lastAutoLookupCodeRef.current) {
                            setLookupHint(null);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (!catalogOpen || catalogMatches.length === 0) return;
                          if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            setActiveOptionIdx((idx) => (idx + 1) % catalogMatches.length);
                          } else if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            setActiveOptionIdx(
                              (idx) => (idx - 1 + catalogMatches.length) % catalogMatches.length
                            );
                          } else if (e.key === 'Enter') {
                            const cleaned = newCode.trim().toUpperCase();
                            if (!/^[A-Z]{3}$/.test(cleaned) || catalogMatches.length > 0) {
                              e.preventDefault();
                              selectCatalogCurrency(catalogMatches[activeOptionIdx] ?? catalogMatches[0]);
                            }
                          } else if (e.key === 'Escape') {
                            setCatalogOpen(false);
                          }
                        }}
                        placeholder="UZS, узб или сум..."
                        className="glass-input w-full rounded-[10px] py-2 pl-8 pr-3 text-[12.5px]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={lookingUpRate || !/^[A-Za-z]{3}$/.test(newCode.trim())}
                      onClick={() => void autofillCurrency(newCode, { force: true })}
                      title="Подставить русское название, символ и актуальный курс"
                      className="macos-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] font-medium text-[#64D2FF] hover:border-[#0A84FF]/45 hover:text-white disabled:opacity-45"
                    >
                      {lookingUpRate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      Заполнить
                    </button>
                  </div>

                  {/* Autocomplete dropdown */}
                  {catalogOpen && catalogMatches.length > 0 && (
                    <ul
                      role="listbox"
                      aria-label="Подсказки валют"
                      className="animate-scale-in absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-60 overflow-y-auto rounded-xl border border-white/[0.16] bg-[#151822] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.85)]"
                    >
                      {catalogMatches.map((item, idx) => (
                        <li key={item.code} role="option" aria-selected={idx === activeOptionIdx}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onMouseEnter={() => setActiveOptionIdx(idx)}
                            onClick={() => selectCatalogCurrency(item)}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors ${
                              idx === activeOptionIdx
                                ? 'bg-[#0A84FF]/22 text-white'
                                : 'text-white/80 hover:bg-white/[0.08]'
                            }`}
                          >
                            <span className="truncate">
                              <strong className="font-semibold text-white">{item.code}</strong>
                              <span className="mx-1.5 text-white/35">—</span>
                              <span className="text-white/85">{item.name}</span>
                            </span>
                            <span className="shrink-0 rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[11px] font-medium text-[#64D2FF]">
                              {item.symbol}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="new-currency-name"
                    className="mb-1 block text-[11px] font-medium text-white/60"
                  >
                    Название *
                  </label>
                  <input
                    id="new-currency-name"
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Узбекский сум"
                    className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="new-currency-symbol"
                    className="mb-1 block text-[11px] font-medium text-white/60"
                  >
                    Символ
                  </label>
                  <input
                    id="new-currency-symbol"
                    type="text"
                    maxLength={8}
                    value={newSymbol}
                    onChange={(e) => setNewSymbol(e.target.value)}
                    placeholder={/^[A-Z]{3}$/.test(newCode.trim()) ? newCode.trim() : '₸'}
                    className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="new-currency-rate"
                    className="mb-1 block text-[11px] font-medium text-white/60"
                  >
                    Курс (в {settings.base_currency}) *
                  </label>
                  <input
                    id="new-currency-rate"
                    type="text"
                    inputMode="decimal"
                    value={newRate}
                    onChange={(e) => setNewRate(e.target.value)}
                    placeholder={lookingUpRate ? '...' : '0.0064'}
                    className="glass-input tabular w-full rounded-[10px] px-3 py-2 text-[12.5px]"
                  />
                </div>
              </div>

              {lookupHint && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[11.5px] ${
                    lookupHint.tone === 'success'
                      ? 'border-[#30D158]/25 bg-[#30D158]/10 text-[#7CE596]'
                      : lookupHint.tone === 'warning'
                        ? 'border-[#FF9F0A]/30 bg-[#FF9F0A]/10 text-[#FFC870]'
                        : 'border-[#0A84FF]/25 bg-[#0A84FF]/10 text-[#9ED2FF]'
                  }`}
                >
                  {lookupHint.tone === 'info' && (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  )}
                  {lookupHint.tone === 'success' && (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {lookupHint.tone === 'warning' && (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{lookupHint.text}</span>
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-white/70">
                  <input
                    type="checkbox"
                    checked={newIsManual}
                    onChange={(e) => setNewIsManual(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-black/40 accent-[#0A84FF]"
                  />
                  Фиксированный курс (не обновлять автоматически)
                </label>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      resetAddForm();
                      setAddOpen(false);
                    }}
                    className="macos-btn-secondary rounded-[9px] px-3.5 py-1.5 text-[12px] font-medium"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={creatingCurrency}
                    className="macos-btn-primary inline-flex items-center gap-1.5 rounded-[9px] px-4 py-1.5 text-[12px] font-medium disabled:opacity-55"
                  >
                    {creatingCurrency && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Добавить
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Quick Templates Manager */}
      <TemplatesManager
        templates={templates}
        currencies={currencies}
        baseCurrency={settings.base_currency}
        onCreateTemplate={onCreateTemplate}
        onUpdateTemplate={onUpdateTemplate}
        onDeleteTemplate={onDeleteTemplate}
        onNotify={onNotify}
      />

      {/* Cross-device Sync (Wi-Fi QR & .subpulse-sync snapshots) */}
      <SyncPanel onNotify={onNotify} onDataChanged={onDataChanged} />

      {/* Local Charge Notifications (Android) */}
      <NotificationsPanel subscriptions={subscriptions} onNotify={onNotify} />

      {/* Demo data / database section */}
      <div className="glass-panel rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF9F0A]/15 text-[#FF9F0A] ring-1 ring-inset ring-[#FF9F0A]/25">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-[14.5px] font-semibold text-white">Демо-данные</h3>
              <p className="mt-0.5 text-[12px] leading-relaxed text-white/50">
                Сейчас в локальной базе записей:{' '}
                <strong className="tabular text-white/85">{subscriptionsCount}</strong>.
                Сброс заменит все подписки на готовый демонстрационный набор.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-4 py-2 text-[12.5px] font-medium text-[#FFB340] transition-colors hover:bg-[#FF9F0A]/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Сбросить демо-данные
          </button>
        </div>
      </div>

      {/* Inline confirmation modal for Reset Demo Data */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="reset-demo-title"
        >
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-md animate-fade-in"
            onClick={() => setConfirmResetOpen(false)}
            aria-hidden="true"
          />
          <div className="animate-scale-in relative z-10 w-full max-w-md rounded-2xl border border-[#FF9F0A]/25 bg-[#161922]/95 p-6 shadow-modal backdrop-blur-2xl">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#FF9F0A]/15 text-[#FF9F0A]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 id="reset-demo-title" className="text-[16px] font-semibold text-white">
              Сбросить базу к демо-данным?
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-white/60">
              Все ваши текущие подписки будут удалены и заменены демонстрационным набором.
              Настройки валюты сохранятся.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmResetOpen(false)}
                className="macos-btn-secondary rounded-[10px] px-4 py-2 text-[13px] font-medium"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetConfirm}
                className="inline-flex items-center gap-2 rounded-[10px] bg-[#FF9F0A] px-4 py-2 text-[13px] font-semibold text-black transition-colors hover:bg-[#ffb340] disabled:opacity-60"
              >
                {resetting && <Loader2 className="h-4 w-4 animate-spin" />}
                Сбросить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
