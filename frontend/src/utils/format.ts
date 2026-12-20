import type {
  BillingCycle,
  Currency,
  CurrencyItem,
  DashboardWidgetConfig,
  ExchangeRates,
  SubscriptionCategory,
  SubscriptionStatus,
} from '../types';

export const CURRENCIES: Currency[] = ['RUB', 'USD', 'EUR'];

export const CURRENCY_SYMBOLS: Record<string, string> = {
  RUB: '₽',
  USD: '$',
  EUR: '€',
  KZT: '₸',
  TRY: '₺',
  GBP: '£',
  AED: 'د.إ',
  GEL: '₾',
  BYN: 'Br',
  CHF: 'CHF',
  JPY: '¥',
};

export const CURRENCY_LABELS: Record<string, string> = {
  RUB: 'Российский рубль',
  USD: 'Доллар США',
  EUR: 'Евро',
  KZT: 'Казахстанский тенге',
  TRY: 'Турецкая лира',
  GBP: 'Фунт стерлингов',
  AED: 'Дирхам ОАЭ',
  GEL: 'Грузинский лари',
  BYN: 'Белорусский рубль',
  CHF: 'Швейцарский франк',
  JPY: 'Японская иена',
};

export const SUGGESTED_CURRENCIES: Array<{
  code: string;
  name: string;
  symbol: string;
  approxRateRub: number;
}> = [
  { code: 'KZT', name: 'Казахстанский тенге', symbol: '₸', approxRateRub: 0.19 },
  { code: 'TRY', name: 'Турецкая лира', symbol: '₺', approxRateRub: 2.6 },
  { code: 'GBP', name: 'Фунт стерлингов', symbol: '£', approxRateRub: 118 },
  { code: 'AED', name: 'Дирхам ОАЭ', symbol: 'د.إ', approxRateRub: 25 },
  { code: 'GEL', name: 'Грузинский лари', symbol: '₾', approxRateRub: 34 },
  { code: 'BYN', name: 'Белорусский рубль', symbol: 'Br', approxRateRub: 28 },
  { code: 'CHF', name: 'Швейцарский франк', symbol: 'CHF', approxRateRub: 105 },
  { code: 'JPY', name: 'Японская иена', symbol: '¥', approxRateRub: 0.61 },
];

export const DEFAULT_DASHBOARD_LAYOUT: DashboardWidgetConfig[] = [
  { id: 'kpi-monthly', type: 'kpi_monthly', width: 'compact', visible: true },
  { id: 'kpi-yearly', type: 'kpi_yearly', width: 'compact', visible: true },
  {
    id: 'kpi-upcoming',
    type: 'kpi_upcoming',
    width: 'compact',
    visible: true,
    settings: { days: 7 },
  },
  { id: 'kpi-top-category', type: 'kpi_top_category', width: 'compact', visible: true },
  { id: 'category-chart', type: 'category_chart', width: 'medium', visible: true },
  {
    id: 'forecast-chart',
    type: 'forecast_chart',
    width: 'large',
    visible: true,
    settings: { forecast_mode: 'actual_total', chart_kind: 'bar' },
  },
  {
    id: 'upcoming-list',
    type: 'upcoming_list',
    width: 'wide',
    visible: true,
    settings: { days: 7 },
  },
];

export function buildCurrencySymbolMap(
  currencies?: CurrencyItem[]
): Record<string, string> {
  const map: Record<string, string> = { ...CURRENCY_SYMBOLS };
  if (currencies) {
    for (const item of currencies) {
      if (item.code && item.symbol) {
        map[item.code] = item.symbol;
      }
    }
  }
  return map;
}

export function getCurrencySymbol(
  code: string,
  currencies?: CurrencyItem[]
): string {
  const upper = (code || '').toUpperCase();
  const match = currencies?.find((c) => c.code.toUpperCase() === upper);
  if (match?.symbol) return match.symbol;
  return CURRENCY_SYMBOLS[upper] ?? code;
}

/**
 * Formats a currency selector label without duplicating code when symbol === code
 * (e.g. RUB + ₽ -> "₽ RUB", UZS + UZS -> "UZS").
 */
export function formatCurrencyLabel(code: string, symbol?: string): string {
  const upper = (code || 'RUB').trim().toUpperCase();
  const sym = (symbol || '').trim();
  if (!sym || sym.toUpperCase() === upper) return upper;
  return `${sym} ${upper}`;
}

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  weekly: 'Еженедельно',
  monthly: 'Ежемесячно',
  quarterly: 'Ежеквартально',
  yearly: 'Ежегодно',
};

export const BILLING_CYCLE_SHORT: Record<BillingCycle, string> = {
  weekly: 'нед.',
  monthly: 'мес.',
  quarterly: 'кв.',
  yearly: 'год',
};

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: 'Активна',
  paused: 'На паузе',
};

export const CATEGORIES: SubscriptionCategory[] = [
  'Стриминг',
  'Музыка',
  'AI и разработка',
  'Облако',
  'Продуктивность',
  'Фитнес',
  'Новости',
  'Игры',
  'Финансы',
  'Другое',
];

export const CATEGORY_COLORS: Record<string, string> = {
  Стриминг: '#FF453A',
  Музыка: '#30D158',
  'AI и разработка': '#0A84FF',
  Облако: '#64D2FF',
  Продуктивность: '#BF5AF2',
  Фитнес: '#FF9F0A',
  Новости: '#FFD60A',
  Игры: '#5E5CE6',
  Финансы: '#32D74B',
  Другое: '#8E8E93',
};

export const COLOR_PALETTE = [
  '#0A84FF',
  '#64D2FF',
  '#30D158',
  '#32ADE6',
  '#5E5CE6',
  '#BF5AF2',
  '#FF375F',
  '#FF453A',
  '#FF9F0A',
  '#FFD60A',
  '#AC8E68',
  '#8E8E93',
];

export const ICON_OPTIONS = [
  { id: 'tv', label: 'Видео' },
  { id: 'music', label: 'Музыка' },
  { id: 'sparkles', label: 'AI' },
  { id: 'code', label: 'Код' },
  { id: 'cloud', label: 'Облако' },
  { id: 'layers', label: 'Сервис' },
  { id: 'dumbbell', label: 'Фитнес' },
  { id: 'newspaper', label: 'Новости' },
  { id: 'gamepad', label: 'Игры' },
  { id: 'wallet', label: 'Финансы' },
  { id: 'shield', label: 'Защита' },
  { id: 'zap', label: 'Плюс' },
  { id: 'film', label: 'Кино' },
  { id: 'headphones', label: 'Аудио' },
  { id: 'book', label: 'Книги' },
  { id: 'globe', label: 'Веб' },
  { id: 'pen', label: 'Дизайн' },
  { id: 'hard-drive', label: 'Диск' },
] as const;

export interface BrandPreset {
  name: string;
  category: SubscriptionCategory;
  amount: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  color: string;
  icon: string;
  url: string;
}

export const BRAND_PRESETS: BrandPreset[] = [
  {
    name: 'Netflix',
    category: 'Стриминг',
    amount: 15.49,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#FF453A',
    icon: 'film',
    url: 'https://www.netflix.com',
  },
  {
    name: 'Spotify',
    category: 'Музыка',
    amount: 11.99,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#30D158',
    icon: 'music',
    url: 'https://open.spotify.com',
  },
  {
    name: 'ChatGPT Plus',
    category: 'AI и разработка',
    amount: 20,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#0A84FF',
    icon: 'sparkles',
    url: 'https://chatgpt.com',
  },
  {
    name: 'iCloud+',
    category: 'Облако',
    amount: 2.99,
    currency: 'EUR',
    billing_cycle: 'monthly',
    color: '#64D2FF',
    icon: 'cloud',
    url: 'https://www.icloud.com',
  },
  {
    name: 'Notion',
    category: 'Продуктивность',
    amount: 10,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#8E8E93',
    icon: 'layers',
    url: 'https://www.notion.so',
  },
  {
    name: 'Figma',
    category: 'Продуктивность',
    amount: 15,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#BF5AF2',
    icon: 'pen',
    url: 'https://www.figma.com',
  },
  {
    name: 'GitHub Copilot',
    category: 'AI и разработка',
    amount: 10,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#5E5CE6',
    icon: 'code',
    url: 'https://github.com/features/copilot',
  },
  {
    name: 'YouTube Premium',
    category: 'Стриминг',
    amount: 13.99,
    currency: 'USD',
    billing_cycle: 'monthly',
    color: '#FF375F',
    icon: 'tv',
    url: 'https://www.youtube.com/premium',
  },
  {
    name: 'Яндекс Плюс',
    category: 'Стриминг',
    amount: 399,
    currency: 'RUB',
    billing_cycle: 'monthly',
    color: '#FF9F0A',
    icon: 'zap',
    url: 'https://plus.yandex.ru',
  },
];

const ZERO_DECIMAL_CURRENCIES = new Set([
  'RUB', 'JPY', 'KZT', 'UZS', 'AMD', 'KRW', 'IDR', 'VND', 'CLP', 'HUF', 'ISK',
]);

export function formatMoney(
  value: number,
  currency: Currency = 'RUB',
  options?: { maximumFractionDigits?: number; compact?: boolean },
  symbolMap?: Record<string, string>
): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  const code = (currency || 'RUB').toUpperCase();
  const isZeroDec =
    ZERO_DECIMAL_CURRENCIES.has(code) || Math.abs(safeValue) >= 1000;
  const defaultDecimals = options?.compact
    ? 1
    : isZeroDec
      ? 0
      : Math.abs(safeValue % 1) < 0.005
        ? 0
        : 2;
  const maximumFractionDigits = options?.maximumFractionDigits ?? defaultDecimals;
  const minimumFractionDigits =
    options?.compact || maximumFractionDigits === 0
      ? 0
      : Math.min(2, maximumFractionDigits);
  const notation = options?.compact ? 'compact' : 'standard';

  try {
    if (/^[A-Z]{3}$/.test(code)) {
      return new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: code,
        notation,
        minimumFractionDigits,
        maximumFractionDigits,
      }).format(safeValue);
    }
  } catch {
    // Unknown ISO currency code -> fallback formatting below
  }

  const formattedNum = new Intl.NumberFormat('ru-RU', {
    notation,
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(safeValue);
  const symbol = symbolMap?.[code] ?? CURRENCY_SYMBOLS[code] ?? code;
  return `${formattedNum}\u00A0${symbol}`;
}

/**
 * Formats large sums compactly for tight containers (donut center, sidebar card).
 */
export function formatCompactMoney(
  value: number,
  currency: Currency = 'RUB',
  symbolMap?: Record<string, string>,
  compactThreshold = 100_000
): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  if (Math.abs(safeValue) >= compactThreshold) {
    return formatMoney(
      safeValue,
      currency,
      { compact: true, maximumFractionDigits: Math.abs(safeValue) >= 1_000_000 ? 2 : 0 },
      symbolMap
    );
  }
  return formatMoney(safeValue, currency, undefined, symbolMap);
}

export function formatDateTimeRu(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatNumber(value: number, maxDecimals = 0): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: maxDecimals,
  }).format(safeValue);
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = parseLocalIsoDate(isoDate);
  if (!parsed) return isoDate;
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
  }).format(parsed);
}

export function formatFullDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = parseLocalIsoDate(isoDate);
  if (!parsed) return isoDate;
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(parsed);
}

export function parseLocalIsoDate(isoDate: string): Date | null {
  const datePart = isoDate.slice(0, 10);
  const parts = datePart.split('-').map(Number);
  if (parts.length !== 3 || parts.some((p) => Number.isNaN(p))) {
    const fallback = new Date(isoDate);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  const [year, month, day] = parts;
  return new Date(year, month - 1, day);
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatRelativeDays(daysUntilBilling: number): string {
  if (daysUntilBilling === 0) return 'Сегодня';
  if (daysUntilBilling === 1) return 'Завтра';
  if (daysUntilBilling > 1) return `Через ${daysUntilBilling} дн.`;
  return `Просрочено на ${Math.abs(daysUntilBilling)} дн.`;
}

export function getUrgencyTone(
  daysUntilBilling: number,
  status: SubscriptionStatus
): 'paused' | 'overdue' | 'soon' | 'upcoming' | 'later' {
  if (status === 'paused') return 'paused';
  if (daysUntilBilling < 0) return 'overdue';
  if (daysUntilBilling <= 3) return 'soon';
  if (daysUntilBilling <= 7) return 'upcoming';
  return 'later';
}

export function pluralizeSubscriptions(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} подписка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} подписки`;
  return `${count} подписок`;
}

export function pluralizeCharges(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} списание`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} списания`;
  return `${count} списаний`;
}

export function toSafeUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return url.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function convertCurrencyLocal(
  amount: number,
  from: Currency,
  to: Currency,
  rates: ExchangeRates
): number {
  if (!Number.isFinite(amount)) return 0;
  const fromCode = (from || '').toUpperCase();
  const toCode = (to || '').toUpperCase();
  if (fromCode === toCode) return amount;
  const fromRate = rates[fromCode] && rates[fromCode] > 0 ? rates[fromCode] : 1;
  const toRate = rates[toCode] && rates[toCode] > 0 ? rates[toCode] : 1;
  return amount * (fromRate / toRate);
}

export function calculateMonthlyEquivalent(amount: number, cycle: BillingCycle): number {
  switch (cycle) {
    case 'weekly':
      return (amount * 52) / 12;
    case 'monthly':
      return amount;
    case 'quarterly':
      return amount / 3;
    case 'yearly':
      return amount / 12;
    default:
      return amount;
  }
}

export function getCategoryColor(category: string, customColor?: string): string {
  if (customColor && /^#[0-9a-fA-F]{6}$/.test(customColor)) return customColor;
  return CATEGORY_COLORS[category] ?? '#8E8E93';
}
