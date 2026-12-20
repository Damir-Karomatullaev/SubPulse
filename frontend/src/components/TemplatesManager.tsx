import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillingCycle,
  CurrencyItem,
  SubscriptionTemplate,
  TemplatePayload,
  ToastItem,
} from '../types';
import {
  BILLING_CYCLE_LABELS,
  BILLING_CYCLE_SHORT,
  CATEGORIES,
  COLOR_PALETTE,
  ICON_OPTIONS,
  buildCurrencySymbolMap,
  formatCurrencyLabel,
  formatMoney,
  getCurrencySymbol,
  toSafeUrl,
} from '../utils/format';
import { IconGlyph, ServiceBadge } from './ServiceBadge';

interface TemplatesManagerProps {
  templates: SubscriptionTemplate[];
  currencies: CurrencyItem[];
  baseCurrency: string;
  onCreateTemplate: (payload: TemplatePayload) => Promise<SubscriptionTemplate>;
  onUpdateTemplate: (
    id: number,
    payload: Partial<TemplatePayload>
  ) => Promise<SubscriptionTemplate>;
  onDeleteTemplate: (id: number) => Promise<void>;
  onNotify: (type: ToastItem['type'], title: string, description?: string) => void;
}

interface TemplateDraft {
  name: string;
  category: string;
  amount: string;
  currency: string;
  billing_cycle: BillingCycle;
  color: string;
  icon: string;
  payment_method: string;
  url: string;
  notes: string;
}

function makeEmptyDraft(baseCurrency: string): TemplateDraft {
  return {
    name: '',
    category: 'Стриминг',
    amount: '',
    currency: baseCurrency || 'RUB',
    billing_cycle: 'monthly',
    color: '#0A84FF',
    icon: 'sparkles',
    payment_method: '',
    url: '',
    notes: '',
  };
}

function fromTemplate(tpl: SubscriptionTemplate): TemplateDraft {
  return {
    name: tpl.name,
    category: tpl.category,
    amount: String(tpl.amount),
    currency: tpl.currency,
    billing_cycle: tpl.billing_cycle,
    color: tpl.color || '#0A84FF',
    icon: tpl.icon || 'layers',
    payment_method: tpl.payment_method || '',
    url: tpl.url || '',
    notes: tpl.notes || '',
  };
}

export const TemplatesManager: React.FC<TemplatesManagerProps> = ({
  templates,
  currencies,
  baseCurrency,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onNotify,
}) => {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<TemplateDraft>(() => makeEmptyDraft(baseCurrency));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const symbolMap = useMemo(() => buildCurrencySymbolMap(currencies), [currencies]);
  const currencyOptions = useMemo(() => {
    if (currencies.length > 0) return currencies;
    return [
      { code: 'RUB', name: 'Российский рубль', symbol: '₽' },
      { code: 'USD', name: 'Доллар США', symbol: '$' },
      { code: 'EUR', name: 'Евро', symbol: '€' },
    ];
  }, [currencies]);

  const closeForm = () => {
    setAdding(false);
    setEditingId(null);
    setFormError(null);
  };

  const openAdd = () => {
    setConfirmDeleteId(null);
    setEditingId(null);
    setDraft(makeEmptyDraft(baseCurrency));
    setFormError(null);
    setAdding(true);
  };

  const openEdit = (tpl: SubscriptionTemplate) => {
    setConfirmDeleteId(null);
    setAdding(false);
    setDraft(fromTemplate(tpl));
    setFormError(null);
    setEditingId(tpl.id);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = draft.name.trim();
    const parsedAmount = Number(draft.amount.replace(',', '.').trim());
    if (!trimmedName) {
      setFormError('Введите название шаблона.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Укажите корректную сумму больше нуля.');
      return;
    }
    if (draft.url.trim() && !toSafeUrl(draft.url)) {
      setFormError('Ссылка должна начинаться с https:// или http://.');
      return;
    }

    const payload: TemplatePayload = {
      name: trimmedName,
      category: draft.category,
      amount: parsedAmount,
      currency: draft.currency,
      billing_cycle: draft.billing_cycle,
      color: draft.color,
      icon: draft.icon,
      payment_method: draft.payment_method.trim(),
      url: draft.url.trim(),
      notes: draft.notes.trim(),
    };

    setSaving(true);
    setFormError(null);
    try {
      if (editingId !== null) {
        const updated = await onUpdateTemplate(editingId, payload);
        onNotify('success', 'Шаблон обновлён', `«${updated.name}» сохранён.`);
      } else {
        const created = await onCreateTemplate(payload);
        onNotify('success', 'Шаблон добавлен', `«${created.name}» готов к использованию.`);
      }
      closeForm();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить шаблон.';
      setFormError(msg);
      onNotify('error', 'Ошибка сохранения шаблона', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (tpl: SubscriptionTemplate) => {
    setDeletingId(tpl.id);
    try {
      await onDeleteTemplate(tpl.id);
      if (editingId === tpl.id) closeForm();
      setConfirmDeleteId(null);
      onNotify('success', 'Шаблон удалён', `«${tpl.name}» удалён.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось удалить шаблон.';
      onNotify('error', 'Ошибка удаления', msg);
    } finally {
      setDeletingId(null);
    }
  };

  const renderInlineForm = (mode: 'create' | 'edit') => (
    <form
      onSubmit={handleSave}
      className="animate-fade-in space-y-3.5 rounded-2xl border border-[#0A84FF]/30 bg-[#0A84FF]/[0.06] p-4"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <ServiceBadge icon={draft.icon} color={draft.color} size="xs" />
          <span className="text-[13px] font-semibold text-white">
            {mode === 'create' ? 'Новый быстрый шаблон' : 'Редактирование шаблона'}
          </span>
        </div>
        <button
          type="button"
          onClick={closeForm}
          aria-label="Закрыть форму шаблона"
          className="rounded-lg p-1 text-white/50 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {formError && (
        <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-3 py-2 text-[12px] text-[#FF8982]">
          {formError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Название *
          </label>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            placeholder="Например, Яндекс Плюс"
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Категория
          </label>
          <select
            value={draft.category}
            onChange={(e) => setDraft((p) => ({ ...p, category: e.target.value }))}
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Сумма *
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={draft.amount}
            onChange={(e) => setDraft((p) => ({ ...p, amount: e.target.value }))}
            placeholder="399"
            className="glass-input tabular w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Валюта
          </label>
          <select
            value={draft.currency}
            onChange={(e) => setDraft((p) => ({ ...p, currency: e.target.value }))}
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          >
            {currencyOptions.map((cur) => (
              <option key={cur.code} value={cur.code}>
                {formatCurrencyLabel(
                  cur.code,
                  cur.symbol || getCurrencySymbol(cur.code, currencies)
                )}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Периодичность
          </label>
          <select
            value={draft.billing_cycle}
            onChange={(e) =>
              setDraft((p) => ({ ...p, billing_cycle: e.target.value as BillingCycle }))
            }
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          >
            {(Object.keys(BILLING_CYCLE_LABELS) as BillingCycle[]).map((cycle) => (
              <option key={cycle} value={cycle}>
                {BILLING_CYCLE_LABELS[cycle]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-1.5 block text-[11px] font-medium text-white/60">Цвет</span>
          <div className="flex flex-wrap gap-1.5">
            {COLOR_PALETTE.map((hex) => {
              const active = draft.color.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, color: hex }))}
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110 ${
                    active ? 'ring-2 ring-white ring-offset-2 ring-offset-[#131620]' : ''
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Цвет ${hex}`}
                >
                  {active && <Check className="h-3 w-3 text-white drop-shadow" />}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-[11px] font-medium text-white/60">Иконка</span>
          <div className="grid grid-cols-9 gap-1">
            {ICON_OPTIONS.map((opt) => {
              const active = draft.icon === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, icon: opt.id }))}
                  title={opt.label}
                  className={`flex h-7 items-center justify-center rounded-[7px] border transition-colors ${
                    active
                      ? 'border-[#0A84FF] bg-[#0A84FF]/20 text-white'
                      : 'border-white/[0.07] bg-white/[0.03] text-white/50 hover:bg-white/[0.09] hover:text-white'
                  }`}
                >
                  <IconGlyph name={opt.id} className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Способ оплаты
          </label>
          <input
            type="text"
            value={draft.payment_method}
            onChange={(e) => setDraft((p) => ({ ...p, payment_method: e.target.value }))}
            placeholder="Visa •• 4242"
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-white/60">
            Ссылка
          </label>
          <input
            type="url"
            value={draft.url}
            onChange={(e) => setDraft((p) => ({ ...p, url: e.target.value }))}
            placeholder="https://example.com"
            className="glass-input w-full rounded-[10px] px-3 py-2 text-[12.5px]"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={closeForm}
          className="macos-btn-secondary rounded-[9px] px-3.5 py-1.5 text-[12px] font-medium"
        >
          Отмена
        </button>
        <button
          type="submit"
          disabled={saving}
          className="macos-btn-primary inline-flex items-center gap-1.5 rounded-[9px] px-4 py-1.5 text-[12px] font-medium disabled:opacity-55"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {mode === 'create' ? 'Добавить шаблон' : 'Сохранить'}
        </button>
      </div>
    </form>
  );

  return (
    <div className="glass-panel rounded-2xl p-6 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#BF5AF2]/15 text-[#DA9EFF] ring-1 ring-inset ring-[#BF5AF2]/25">
            <Bookmark className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-white">Быстрые шаблоны</h3>
            <p className="mt-0.5 text-[12px] text-white/50">
              Сохраняются в базе SQLite и появляются при создании новой подписки.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={adding ? closeForm : openAdd}
          className="macos-btn-secondary inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12.5px] font-medium"
        >
          {adding ? (
            <>
              <X className="h-3.5 w-3.5" />
              Отменить
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5 text-[#64D2FF]" />
              Новый шаблон
            </>
          )}
        </button>
      </div>

      {adding && renderInlineForm('create')}

      {templates.length === 0 && !adding ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] px-4 py-6 text-center">
          <p className="text-[13px] font-medium text-white/65">Шаблонов пока нет</p>
          <p className="mt-1 text-[12px] text-white/45">
            Создайте первый шаблон, чтобы добавлять частые подписки в один клик.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {templates.map((tpl) => {
            if (editingId === tpl.id) {
              return <div key={tpl.id}>{renderInlineForm('edit')}</div>;
            }
            const isConfirming = confirmDeleteId === tpl.id;
            return (
              <div
                key={tpl.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-3 transition-colors hover:border-white/[0.13] hover:bg-white/[0.04] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <ServiceBadge icon={tpl.icon} color={tpl.color} size="sm" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold text-white/95">
                        {tpl.name}
                      </span>
                      <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-white/60">
                        {tpl.category}
                      </span>
                    </div>
                    <p className="tabular mt-0.5 text-[12px] text-white/50">
                      {formatMoney(tpl.amount, tpl.currency, undefined, symbolMap)} /{' '}
                      {BILLING_CYCLE_SHORT[tpl.billing_cycle]}
                      {tpl.payment_method ? ` · ${tpl.payment_method}` : ''}
                    </p>
                  </div>
                </div>

                {isConfirming ? (
                  <div className="flex shrink-0 items-center justify-end gap-1.5">
                    <span className="mr-1 text-[11.5px] text-[#FF8982]">Удалить?</span>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-lg px-2.5 py-1 text-[11.5px] font-medium text-white/65 hover:bg-white/[0.08] hover:text-white"
                    >
                      Нет
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === tpl.id}
                      onClick={() => void handleDelete(tpl)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#FF453A] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#ff5e54] disabled:opacity-55"
                    >
                      {deletingId === tpl.id && <Loader2 className="h-3 w-3 animate-spin" />}
                      Да
                    </button>
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(tpl)}
                      title="Редактировать шаблон"
                      aria-label={`Редактировать шаблон ${tpl.name}`}
                      className="rounded-lg p-2 text-white/50 transition-colors hover:bg-[#0A84FF]/15 hover:text-[#64D2FF]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(tpl.id)}
                      title="Удалить шаблон"
                      aria-label={`Удалить шаблон ${tpl.name}`}
                      className="rounded-lg p-2 text-white/50 transition-colors hover:bg-[#FF453A]/15 hover:text-[#FF453A]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
