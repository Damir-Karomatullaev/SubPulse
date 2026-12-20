import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Check, Loader2, Pencil, Trash2, X } from 'lucide-react';
import type {
  BillingCycle,
  Currency,
  CurrencyItem,
  ExchangeRates,
  Subscription,
  SubscriptionPayload,
  SubscriptionStatus,
  SubscriptionTemplate,
  TemplatePayload,
  ToastItem,
} from '../types';
import {
  BILLING_CYCLE_LABELS,
  BILLING_CYCLE_SHORT,
  CATEGORIES,
  CATEGORY_COLORS,
  COLOR_PALETTE,
  ICON_OPTIONS,
  buildCurrencySymbolMap,
  calculateMonthlyEquivalent,
  convertCurrencyLocal,
  formatCurrencyLabel,
  formatMoney,
  getCurrencySymbol,
  getTodayIso,
  toSafeUrl,
} from '../utils/format';
import { IconGlyph, ServiceBadge } from './ServiceBadge';

interface SubscriptionModalProps {
  open: boolean;
  editing: Subscription | null;
  baseCurrency: Currency;
  currencies: CurrencyItem[];
  exchangeRates: ExchangeRates;
  templates: SubscriptionTemplate[];
  onClose: () => void;
  onSubmit: (payload: SubscriptionPayload, editingId?: number) => Promise<void>;
  onCreateTemplate: (payload: TemplatePayload) => Promise<SubscriptionTemplate>;
  onUpdateTemplate: (
    id: number,
    payload: Partial<TemplatePayload>
  ) => Promise<SubscriptionTemplate>;
  onDeleteTemplate: (id: number) => Promise<void>;
  onNotify: (type: ToastItem['type'], title: string, description?: string) => void;
}

const DEFAULT_FORM: SubscriptionPayload = {
  name: '',
  category: 'Стриминг',
  amount: 0,
  currency: 'RUB',
  billing_cycle: 'monthly',
  next_billing_date: getTodayIso(),
  status: 'active',
  payment_method: '',
  color: '#0A84FF',
  icon: 'sparkles',
  url: '',
  notes: '',
  auto_renew: true,
};

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  open,
  editing,
  baseCurrency,
  currencies,
  exchangeRates,
  templates,
  onClose,
  onSubmit,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onNotify,
}) => {
  const [form, setForm] = useState<SubscriptionPayload>(DEFAULT_FORM);
  const [amountInput, setAmountInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [manageTemplates, setManageTemplates] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<number | null>(null);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<number | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<number | null>(null);

  const symbolMap = useMemo(() => buildCurrencySymbolMap(currencies), [currencies]);
  const currencyOptions = useMemo(() => {
    if (currencies.length > 0) return currencies;
    return [
      { code: 'RUB', name: 'Российский рубль', symbol: '₽' },
      { code: 'USD', name: 'Доллар США', symbol: '$' },
      { code: 'EUR', name: 'Евро', symbol: '€' },
    ];
  }, [currencies]);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setForm({
        name: editing.name,
        category: editing.category,
        amount: editing.amount,
        currency: editing.currency,
        billing_cycle: editing.billing_cycle,
        next_billing_date: editing.next_billing_date.slice(0, 10),
        status: editing.status,
        payment_method: editing.payment_method || '',
        color: editing.color || CATEGORY_COLORS[editing.category] || '#0A84FF',
        icon: editing.icon || 'layers',
        url: editing.url || '',
        notes: editing.notes || '',
        auto_renew: Boolean(editing.auto_renew),
      });
      setAmountInput(String(editing.amount));
    } else {
      setForm({
        ...DEFAULT_FORM,
        currency: baseCurrency,
        next_billing_date: getTodayIso(),
      });
      setAmountInput('');
    }
    setErrors({});
    setSubmitError(null);
    setManageTemplates(false);
    setEditingTemplateId(null);
    setConfirmDeleteTemplateId(null);
  }, [open, editing, baseCurrency]);

  const numericAmount = useMemo(() => {
    const normalized = amountInput.replace(',', '.').trim();
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [amountInput]);

  const previewMonthlyInBase = useMemo(() => {
    const inBase = convertCurrencyLocal(
      numericAmount,
      form.currency,
      baseCurrency,
      exchangeRates
    );
    return calculateMonthlyEquivalent(inBase, form.billing_cycle);
  }, [numericAmount, form.currency, form.billing_cycle, baseCurrency, exchangeRates]);

  const previewYearlyInBase = previewMonthlyInBase * 12;

  if (!open) return null;

  const editingTemplate =
    editingTemplateId !== null
      ? templates.find((t) => t.id === editingTemplateId) ?? null
      : null;

  const applyTemplate = (tpl: SubscriptionTemplate) => {
    setForm((prev) => ({
      ...prev,
      name: tpl.name,
      category: tpl.category,
      amount: tpl.amount,
      currency: tpl.currency,
      billing_cycle: tpl.billing_cycle,
      color: tpl.color || '#0A84FF',
      icon: tpl.icon || 'layers',
      payment_method: tpl.payment_method || '',
      url: tpl.url || '',
      notes: tpl.notes || '',
    }));
    setAmountInput(String(tpl.amount));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.name;
      delete next.amount;
      delete next.url;
      return next;
    });
  };

  const handleSaveAsTemplate = async () => {
    const nextErrors: Record<string, string> = {};
    if (!form.name.trim()) {
      nextErrors.name = 'Введите название шаблона.';
    }
    if (numericAmount <= 0) {
      nextErrors.amount = 'Укажите корректную сумму больше нуля.';
    }
    if (form.url.trim() && !toSafeUrl(form.url)) {
      nextErrors.url = 'Ссылка должна начинаться с https:// или http://.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...nextErrors }));
      return;
    }

    const payload: TemplatePayload = {
      name: form.name.trim(),
      category: form.category,
      amount: numericAmount,
      currency: form.currency,
      billing_cycle: form.billing_cycle,
      color: form.color,
      icon: form.icon,
      payment_method: form.payment_method.trim(),
      url: form.url.trim(),
      notes: form.notes.trim(),
    };

    setSavingTemplate(true);
    setSubmitError(null);
    try {
      if (editingTemplateId !== null) {
        const updated = await onUpdateTemplate(editingTemplateId, payload);
        onNotify('success', 'Шаблон обновлён', `«${updated.name}» сохранён.`);
        setEditingTemplateId(null);
      } else {
        const created = await onCreateTemplate(payload);
        onNotify('success', 'Шаблон создан', `«${created.name}» добавлен в быстрые шаблоны.`);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Не удалось сохранить шаблон.';
      setSubmitError(msg);
      onNotify('error', 'Ошибка сохранения шаблона', msg);
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplateConfirm = async (tpl: SubscriptionTemplate) => {
    setDeletingTemplateId(tpl.id);
    try {
      await onDeleteTemplate(tpl.id);
      if (editingTemplateId === tpl.id) {
        setEditingTemplateId(null);
      }
      setConfirmDeleteTemplateId(null);
      onNotify('success', 'Шаблон удалён', `«${tpl.name}» удалён.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось удалить шаблон.';
      onNotify('error', 'Ошибка удаления шаблона', msg);
    } finally {
      setDeletingTemplateId(null);
    }
  };

  const validate = (): boolean => {
    const nextErrors: Record<string, string> = {};
    if (!form.name.trim()) {
      nextErrors.name = 'Введите название сервиса.';
    }
    if (numericAmount <= 0) {
      nextErrors.amount = 'Укажите корректную сумму больше нуля.';
    }
    if (!form.next_billing_date) {
      nextErrors.next_billing_date = 'Выберите дату следующего списания.';
    }
    if (form.url.trim() && !toSafeUrl(form.url)) {
      nextErrors.url = 'Ссылка должна начинаться с https:// или http://.';
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit(
        {
          ...form,
          name: form.name.trim(),
          amount: numericAmount,
          payment_method: form.payment_method.trim(),
          url: form.url.trim(),
          notes: form.notes.trim(),
        },
        editing?.id
      );
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Не удалось сохранить подписку.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sub-modal-title"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="animate-scale-in relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#131620]/95 shadow-modal backdrop-blur-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div>
            <h2 id="sub-modal-title" className="text-[17px] font-semibold text-white">
              {editing ? 'Редактировать подписку' : 'Новая подписка'}
            </h2>
            <p className="mt-0.5 text-[12px] text-white/45">
              Все суммы автоматически пересчитываются в {baseCurrency}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="rounded-xl p-2 text-white/50 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </div>

        {/* Scrollable body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Live preview card */}
          <div
            className="flex flex-col gap-3 rounded-2xl border border-white/[0.1] p-4 sm:flex-row sm:items-center sm:justify-between"
            style={{
              background: `linear-gradient(125deg, ${form.color}22 0%, rgba(255,255,255,0.03) 65%)`,
            }}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <ServiceBadge
                icon={form.icon}
                color={form.color}
                size="lg"
                dimmed={form.status === 'paused'}
              />
              <div className="min-w-0">
                <p className="truncate text-[16px] font-semibold text-white">
                  {form.name.trim() || 'Название сервиса'}
                </p>
                <p className="mt-0.5 text-[12px] text-white/55">
                  {form.category} · {BILLING_CYCLE_LABELS[form.billing_cycle]}
                </p>
              </div>
            </div>

            <div className="tabular text-left sm:text-right">
              <div className="text-[19px] font-semibold text-white">
                {formatMoney(numericAmount, form.currency, undefined, symbolMap)}
                <span className="ml-1 text-[12px] font-normal text-white/50">
                  / {BILLING_CYCLE_SHORT[form.billing_cycle]}
                </span>
              </div>
              <div className="mt-0.5 text-[11.5px] text-white/60">
                {formatMoney(previewMonthlyInBase, baseCurrency, undefined, symbolMap)}/мес. ·{' '}
                {formatMoney(previewYearlyInBase, baseCurrency, undefined, symbolMap)}/год
              </div>
            </div>
          </div>

          {/* Quick templates (DB-backed) */}
          {!editing && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-white/50">
                  Быстрые шаблоны
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setManageTemplates((prev) => !prev);
                    setConfirmDeleteTemplateId(null);
                  }}
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    manageTemplates
                      ? 'bg-[#0A84FF]/20 text-[#64D2FF]'
                      : 'text-white/50 hover:bg-white/[0.07] hover:text-white/85'
                  }`}
                >
                  {manageTemplates ? 'Готово' : 'Управлять'}
                </button>
              </div>

              {templates.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] px-3 py-2 text-[11.5px] text-white/45">
                  Пока нет сохранённых шаблонов. Заполните поля ниже и нажмите «Сохранить как шаблон».
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => {
                    const isEditingTpl = editingTemplateId === tpl.id;
                    const isConfirmingDel = confirmDeleteTemplateId === tpl.id;

                    if (isConfirmingDel) {
                      return (
                        <div
                          key={tpl.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#FF453A]/35 bg-[#FF453A]/15 px-2.5 py-1 text-[11px] text-white"
                        >
                          <span>Удалить «{tpl.name}»?</span>
                          <button
                            type="button"
                            disabled={deletingTemplateId === tpl.id}
                            onClick={() => void handleDeleteTemplateConfirm(tpl)}
                            className="rounded-full bg-[#FF453A] px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-[#ff5e54] disabled:opacity-50"
                          >
                            Да
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTemplateId(null)}
                            className="rounded-full px-1.5 py-0.5 text-[10.5px] text-white/70 hover:bg-white/10 hover:text-white"
                          >
                            Нет
                          </button>
                        </div>
                      );
                    }

                    if (manageTemplates) {
                      return (
                        <div
                          key={tpl.id}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11.5px] font-medium transition-colors ${
                            isEditingTpl
                              ? 'border-[#0A84FF]/60 bg-[#0A84FF]/18 text-white'
                              : 'border-white/[0.12] bg-white/[0.05] text-white/85'
                          }`}
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: tpl.color || '#0A84FF' }}
                          />
                          <span className="max-w-[140px] truncate">{tpl.name}</span>
                          <button
                            type="button"
                            title={`Изменить шаблон «${tpl.name}»`}
                            aria-label={`Изменить шаблон ${tpl.name}`}
                            onClick={() => {
                              applyTemplate(tpl);
                              setEditingTemplateId(tpl.id);
                            }}
                            className="ml-0.5 rounded-full p-0.5 text-white/55 hover:bg-[#0A84FF]/25 hover:text-[#64D2FF]"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title={`Удалить шаблон «${tpl.name}»`}
                            aria-label={`Удалить шаблон ${tpl.name}`}
                            onClick={() => setConfirmDeleteTemplateId(tpl.id)}
                            className="rounded-full p-0.5 text-white/55 hover:bg-[#FF453A]/25 hover:text-[#FF453A]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyTemplate(tpl)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11.5px] font-medium text-white/80 transition-colors hover:border-white/[0.18] hover:bg-white/[0.09] hover:text-white"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: tpl.color || '#0A84FF' }}
                        />
                        {tpl.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {editingTemplate && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#0A84FF]/30 bg-[#0A84FF]/10 px-3 py-2 text-[11.5px] text-[#9ED2FF]">
                  <span className="truncate">
                    Редактирование шаблона «{editingTemplate.name}» — сохраните изменения кнопкой ниже
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingTemplateId(null)}
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-white/75 hover:bg-white/10 hover:text-white"
                  >
                    Отменить
                  </button>
                </div>
              )}
            </div>
          )}

          {submitError && (
            <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-4 py-2.5 text-[12.5px] text-[#FF8982]">
              {submitError}
            </div>
          )}

          {/* Core fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="sub-name"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Название *
              </label>
              <input
                id="sub-name"
                type="text"
                value={form.name}
                onChange={(e) => {
                  setForm((p) => ({ ...p, name: e.target.value }));
                  if (errors.name) setErrors((p) => ({ ...p, name: '' }));
                }}
                placeholder="Например, ChatGPT Plus"
                className={`glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px] ${
                  errors.name ? 'border-[#FF453A]' : ''
                }`}
              />
              {errors.name && (
                <p className="mt-1 text-[11px] text-[#FF453A]">{errors.name}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="sub-category"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Категория
              </label>
              <select
                id="sub-category"
                value={form.category}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setForm((p) => ({
                    ...p,
                    category: nextCat,
                  }));
                }}
                className="glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Amount / Currency / Cycle */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="sub-amount"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Сумма *
              </label>
              <input
                id="sub-amount"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (errors.amount) setErrors((p) => ({ ...p, amount: '' }));
                }}
                placeholder="499"
                className={`glass-input tabular w-full rounded-[10px] px-3.5 py-2.5 text-[13px] ${
                  errors.amount ? 'border-[#FF453A]' : ''
                }`}
              />
              {errors.amount && (
                <p className="mt-1 text-[11px] text-[#FF453A]">{errors.amount}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="sub-currency"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Валюта
              </label>
              <select
                id="sub-currency"
                value={form.currency}
                onChange={(e) =>
                  setForm((p) => ({ ...p, currency: e.target.value as Currency }))
                }
                className="glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px]"
              >
                {currencyOptions.map((cur) => (
                  <option key={cur.code} value={cur.code}>
                    {formatCurrencyLabel(
                      cur.code,
                      cur.symbol || getCurrencySymbol(cur.code, currencies)
                    )}{' '}
                    — {cur.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="sub-cycle"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Периодичность
              </label>
              <select
                id="sub-cycle"
                value={form.billing_cycle}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    billing_cycle: e.target.value as BillingCycle,
                  }))
                }
                className="glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px]"
              >
                {(Object.keys(BILLING_CYCLE_LABELS) as BillingCycle[]).map((cycle) => (
                  <option key={cycle} value={cycle}>
                    {BILLING_CYCLE_LABELS[cycle]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Date / Status / Payment method */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="sub-date"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Дата списания *
              </label>
              <input
                id="sub-date"
                type="date"
                value={form.next_billing_date}
                onChange={(e) => {
                  setForm((p) => ({ ...p, next_billing_date: e.target.value }));
                  if (errors.next_billing_date) {
                    setErrors((p) => ({ ...p, next_billing_date: '' }));
                  }
                }}
                className={`glass-input tabular w-full rounded-[10px] px-3.5 py-2.5 text-[13px] ${
                  errors.next_billing_date ? 'border-[#FF453A]' : ''
                }`}
              />
              {errors.next_billing_date && (
                <p className="mt-1 text-[11px] text-[#FF453A]">
                  {errors.next_billing_date}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="sub-status"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Статус
              </label>
              <select
                id="sub-status"
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    status: e.target.value as SubscriptionStatus,
                  }))
                }
                className="glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px]"
              >
                <option value="active">Активна</option>
                <option value="paused">На паузе</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="sub-payment"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Способ оплаты
              </label>
              <input
                id="sub-payment"
                type="text"
                value={form.payment_method}
                onChange={(e) =>
                  setForm((p) => ({ ...p, payment_method: e.target.value }))
                }
                placeholder="Visa •• 4242"
                className="glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px]"
              />
            </div>
          </div>

          {/* Color swatches & Icon picker */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-2 block text-[12px] font-medium text-white/70">
                Цвет значка
              </span>
              <div className="flex flex-wrap gap-2">
                {COLOR_PALETTE.map((hex) => {
                  const active = form.color.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, color: hex }))}
                      aria-label={`Цвет ${hex}`}
                      className={`flex h-7 w-7 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                        active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#131620]' : ''
                      }`}
                      style={{ backgroundColor: hex }}
                    >
                      {active && <Check className="h-3.5 w-3.5 text-white drop-shadow" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-[12px] font-medium text-white/70">
                Иконка
              </span>
              <div className="grid grid-cols-6 gap-1.5">
                {ICON_OPTIONS.map((opt) => {
                  const active = form.icon === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, icon: opt.id }))}
                      title={opt.label}
                      aria-label={`Иконка ${opt.label}`}
                      className={`flex h-8 w-full items-center justify-center rounded-[9px] border transition-all ${
                        active
                          ? 'border-[#0A84FF] bg-[#0A84FF]/20 text-white'
                          : 'border-white/[0.07] bg-white/[0.03] text-white/55 hover:bg-white/[0.08] hover:text-white'
                      }`}
                    >
                      <IconGlyph name={opt.id} className="h-4 w-4" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* URL & Notes */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="sub-url"
                className="mb-1.5 block text-[12px] font-medium text-white/70"
              >
                Ссылка на сервис
              </label>
              <input
                id="sub-url"
                type="url"
                value={form.url}
                onChange={(e) => {
                  setForm((p) => ({ ...p, url: e.target.value }));
                  if (errors.url) setErrors((p) => ({ ...p, url: '' }));
                }}
                placeholder="https://example.com"
                className={`glass-input w-full rounded-[10px] px-3.5 py-2.5 text-[13px] ${
                  errors.url ? 'border-[#FF453A]' : ''
                }`}
              />
              {errors.url && (
                <p className="mt-1 text-[11px] text-[#FF453A]">{errors.url}</p>
              )}
            </div>

            <div className="flex items-end">
              <label className="flex w-full cursor-pointer items-center justify-between rounded-[11px] border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 transition-colors hover:bg-white/[0.05]">
                <div>
                  <span className="block text-[12.5px] font-medium text-white/90">
                    Автопродление
                  </span>
                  <span className="block text-[11px] text-white/45">
                    Списывается автоматически
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={form.auto_renew}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, auto_renew: e.target.checked }))
                  }
                  className="sr-only"
                />
                <span
                  className={`relative inline-flex h-6 w-10 shrink-0 rounded-full transition-colors duration-200 ${
                    form.auto_renew ? 'bg-[#30D158]' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`mt-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
                      form.auto_renew ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </label>
            </div>
          </div>

          <div>
            <label
              htmlFor="sub-notes"
              className="mb-1.5 block text-[12px] font-medium text-white/70"
            >
              Заметки
            </label>
            <textarea
              id="sub-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Тариф, участники семейного плана, напоминание об отмене..."
              className="glass-input w-full resize-none rounded-[10px] px-3.5 py-2.5 text-[13px]"
            />
          </div>

          {/* Footer inside form for Enter submit */}
          <div className="flex flex-col-reverse gap-2.5 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              disabled={savingTemplate || submitting}
              onClick={() => void handleSaveAsTemplate()}
              className="macos-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium text-white/85 disabled:opacity-50"
            >
              {savingTemplate ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5 text-[#64D2FF]" />
              )}
              {editingTemplateId !== null ? 'Обновить шаблон' : 'Сохранить как шаблон'}
            </button>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="macos-btn-secondary rounded-[10px] px-4 py-2 text-[13px] font-medium"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="macos-btn-primary inline-flex items-center gap-2 rounded-[10px] px-5 py-2 text-[13px] font-medium disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {editing ? 'Сохранить изменения' : 'Добавить подписку'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
