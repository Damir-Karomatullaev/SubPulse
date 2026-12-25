import type {
  BillingCycle,
  CategoryBreakdownItem,
  DashboardSummary,
  DashboardWidgetConfig,
  ExchangeRates,
  ForecastMonthItem,
  Subscription,
  SubscriptionPayload,
  TopCategoryInfo,
} from '../../types';

export const DEFAULT_BASE_CURRENCY = 'RUB';
export const DEFAULT_MONTHLY_BUDGET = 15000.0;

export const DEFAULT_CURRENCY_META: Array<{
  code: string;
  name: string;
  symbol: string;
  rate_to_base: number;
  sort_order: number;
}> = [
  { code: 'RUB', name: 'Российский рубль', symbol: '₽', rate_to_base: 1.0, sort_order: 0 },
  { code: 'USD', name: 'Доллар США', symbol: '$', rate_to_base: 92.0, sort_order: 1 },
  { code: 'EUR', name: 'Евро', symbol: '€', rate_to_base: 100.0, sort_order: 2 },
];

export const CATEGORY_COLORS: Record<string, string> = {
  Стриминг: '#e50914',
  Музыка: '#1db954',
  'AI и разработка': '#10a37f',
  Облако: '#0ea5e9',
  Продуктивность: '#6366f1',
  Фитнес: '#ec4899',
  Новости: '#f59e0b',
  Игры: '#8b5cf6',
  Финансы: '#14b8a6',
  Другое: '#64748b',
};

const MONTHLY_MULTIPLIERS: Record<BillingCycle, number> = {
  weekly: 52 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
};

const MONTH_LABELS_RU = [
  '',
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек',
];

export const MONTH_LABELS_RU_FULL = [
  '',
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export const DEFAULT_TEMPLATES = [
  { name: 'Netflix', category: 'Стриминг', amount: 15.49, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#FF453A', icon: 'film', url: 'https://www.netflix.com' },
  { name: 'Spotify', category: 'Музыка', amount: 11.99, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#30D158', icon: 'music', url: 'https://open.spotify.com' },
  { name: 'ChatGPT Plus', category: 'AI и разработка', amount: 20.0, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#0A84FF', icon: 'sparkles', url: 'https://chatgpt.com' },
  { name: 'iCloud+', category: 'Облако', amount: 2.99, currency: 'EUR', billing_cycle: 'monthly' as BillingCycle, color: '#64D2FF', icon: 'cloud', url: 'https://www.icloud.com' },
  { name: 'Notion', category: 'Продуктивность', amount: 10.0, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#8E8E93', icon: 'layers', url: 'https://www.notion.so' },
  { name: 'Figma', category: 'Продуктивность', amount: 15.0, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#BF5AF2', icon: 'pen', url: 'https://www.figma.com' },
  { name: 'GitHub Copilot', category: 'AI и разработка', amount: 10.0, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#5E5CE6', icon: 'code', url: 'https://github.com/features/copilot' },
  { name: 'YouTube Premium', category: 'Стриминг', amount: 13.99, currency: 'USD', billing_cycle: 'monthly' as BillingCycle, color: '#FF375F', icon: 'tv', url: 'https://www.youtube.com/premium' },
  { name: 'Яндекс Плюс', category: 'Стриминг', amount: 399.0, currency: 'RUB', billing_cycle: 'monthly' as BillingCycle, color: '#FF9F0A', icon: 'zap', url: 'https://plus.yandex.ru' },
];

export const DEFAULT_LOCAL_DASHBOARD_LAYOUT: DashboardWidgetConfig[] = [
  { id: 'kpi_monthly', type: 'kpi_monthly', visible: true, width: 'compact', settings: {} },
  { id: 'kpi_yearly', type: 'kpi_yearly', visible: true, width: 'compact', settings: {} },
  { id: 'kpi_upcoming', type: 'kpi_upcoming', visible: true, width: 'compact', settings: { days: 7 } },
  { id: 'kpi_top_category', type: 'kpi_top_category', visible: true, width: 'compact', settings: {} },
  { id: 'category_chart', type: 'category_chart', visible: true, width: 'medium', settings: {} },
  { id: 'forecast_chart', type: 'forecast_chart', visible: true, width: 'large', settings: { forecast_mode: 'actual_total', chart_kind: 'bar' } },
  { id: 'upcoming_list', type: 'upcoming_list', visible: true, width: 'wide', settings: { days: 7 } },
];

export function utcNowIsoMs(): string {
  return new Date().toISOString().replace('Z', '+00:00');
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function round6(val: number): number {
  return Math.round(val * 1_000_000) / 1_000_000;
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
}

export function formatIsoDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysInUtcMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function addMonthsAnchored(
  baseYear: number,
  baseMonth0: number,
  anchorDay: number,
  monthOffset: number
): Date {
  const totalMonths = baseYear * 12 + baseMonth0 + monthOffset;
  const year = Math.floor(totalMonths / 12);
  const month0 = ((totalMonths % 12) + 12) % 12;
  const lastDay = daysInUtcMonth(year, month0);
  return new Date(Date.UTC(year, month0, Math.min(anchorDay, lastDay)));
}

export function occurrenceAtStep(anchorIso: string, cycle: BillingCycle, step: number): string {
  const anchor = parseIsoDate(anchorIso);
  if (cycle === 'weekly') {
    const dt = new Date(anchor.getTime() + step * 7 * 86_400_000);
    return formatIsoDate(dt);
  }
  const monthsPerStep = cycle === 'yearly' ? 12 : cycle === 'quarterly' ? 3 : 1;
  return formatIsoDate(
    addMonthsAnchored(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate(), step * monthsPerStep)
  );
}

export function computeRolloverPlan(
  anchorIso: string,
  cycle: BillingCycle,
  todayIso: string,
  maxSteps = 1200
): { passedDates: string[]; nextBillingDate: string } {
  const passedDates: string[] = [];
  for (let step = 0; step < maxSteps; step += 1) {
    const occ = occurrenceAtStep(anchorIso, cycle, step);
    if (occ >= todayIso) {
      return { passedDates, nextBillingDate: occ };
    }
    passedDates.push(occ);
  }
  return {
    passedDates,
    nextBillingDate: occurrenceAtStep(anchorIso, cycle, maxSteps),
  };
}

export function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  exchangeRates: ExchangeRates
): number {
  const src = fromCurrency.toUpperCase();
  const dst = toCurrency.toUpperCase();
  if (src === dst) return amount;
  const srcRate = exchangeRates[src] && exchangeRates[src] > 0 ? exchangeRates[src] : 1;
  const dstRate = exchangeRates[dst] && exchangeRates[dst] > 0 ? exchangeRates[dst] : 1;
  return (amount * srcRate) / dstRate;
}

export interface RawSubscriptionRow {
  id: number;
  name: string;
  category: string;
  amount: number;
  currency: string;
  billing_cycle: BillingCycle;
  next_billing_date: string;
  status: 'active' | 'paused';
  payment_method: string;
  color: string;
  icon: string;
  url: string;
  notes: string;
  auto_renew: boolean;
  created_at: string;
  updated_at: string;
}

export function enrichSubscription(
  sub: RawSubscriptionRow,
  baseCurrency: string,
  exchangeRates: ExchangeRates,
  todayIso: string = todayIsoDate()
): Subscription {
  const inBase = convertCurrency(sub.amount, sub.currency, baseCurrency, exchangeRates);
  const monthly = inBase * (MONTHLY_MULTIPLIERS[sub.billing_cycle] ?? 1);
  const yearly = monthly * 12;
  const daysUntil = Math.round(
    (parseIsoDate(sub.next_billing_date).getTime() - parseIsoDate(todayIso).getTime()) / 86_400_000
  );
  return {
    ...sub,
    amount: round2(sub.amount),
    amount_in_base: round2(inBase),
    monthly_equivalent: round2(monthly),
    yearly_equivalent: round2(yearly),
    days_until_billing: daysUntil,
  };
}

export function buildDashboardSummary(
  rawSubs: RawSubscriptionRow[],
  baseCurrency: string,
  monthlyBudget: number,
  exchangeRates: ExchangeRates,
  todayIso: string = todayIsoDate()
): DashboardSummary {
  const enriched = rawSubs.map((s) => enrichSubscription(s, baseCurrency, exchangeRates, todayIso));
  const active = enriched.filter((s) => s.status === 'active');
  const paused = enriched.filter((s) => s.status === 'paused');

  const monthlyRaw = active.reduce(
    (sum, s) =>
      sum +
      convertCurrency(s.amount, s.currency, baseCurrency, exchangeRates) *
        (MONTHLY_MULTIPLIERS[s.billing_cycle] ?? 1),
    0
  );
  const monthlyTotal = round2(monthlyRaw);
  const yearlyTotal = round2(monthlyRaw * 12);
  const budgetPct = monthlyBudget > 0 ? round2((monthlyRaw / monthlyBudget) * 100) : 0;

  // Include overdue active items in upcoming windows (parity with macOS backend & Calendar!)
  const sortedActive = [...active].sort((a, b) =>
    a.next_billing_date.localeCompare(b.next_billing_date)
  );
  const upcoming7 = sortedActive.filter((s) => s.days_until_billing <= 7);
  const upcoming30 = sortedActive.filter((s) => s.days_until_billing <= 30);
  const upcoming90 = sortedActive.filter((s) => s.days_until_billing <= 90);
  const overdue = sortedActive.filter((s) => s.days_until_billing < 0);

  const upcoming7Total = round2(upcoming7.reduce((sum, s) => sum + s.amount_in_base, 0));
  const overdueTotal = round2(overdue.reduce((sum, s) => sum + s.amount_in_base, 0));

  const catMap = new Map<string, { monthly: number; count: number; color: string }>();
  for (const s of active) {
    const prev = catMap.get(s.category) ?? {
      monthly: 0,
      count: 0,
      color: s.color || CATEGORY_COLORS[s.category] || '#6366f1',
    };
    const m =
      convertCurrency(s.amount, s.currency, baseCurrency, exchangeRates) *
      (MONTHLY_MULTIPLIERS[s.billing_cycle] ?? 1);
    prev.monthly += m;
    prev.count += 1;
    catMap.set(s.category, prev);
  }

  const byCategory: CategoryBreakdownItem[] = Array.from(catMap.entries())
    .map(([category, info]) => ({
      category,
      monthly_amount: round2(info.monthly),
      yearly_amount: round2(info.monthly * 12),
      share_pct: monthlyRaw > 0 ? round2((info.monthly / monthlyRaw) * 100) : 0,
      count: info.count,
      color: info.color,
    }))
    .sort((a, b) => b.monthly_amount - a.monthly_amount);

  const topCategory: TopCategoryInfo | null =
    byCategory.length > 0
      ? {
          category: byCategory[0].category,
          monthly_amount: byCategory[0].monthly_amount,
          share_pct: byCategory[0].share_pct,
          count: byCategory[0].count,
          color: byCategory[0].color,
        }
      : null;

  // 12-month forecast
  const todayDt = parseIsoDate(todayIso);
  const startYear = todayDt.getUTCFullYear();
  const startMonth0 = todayDt.getUTCMonth();
  const forecastMap = new Map<string, { actual: number; count: number }>();
  for (let i = 0; i < 12; i += 1) {
    const mDt = new Date(Date.UTC(startYear, startMonth0 + i, 1));
    const key = formatIsoDate(mDt).slice(0, 7);
    forecastMap.set(key, { actual: 0, count: 0 });
  }
  const endHorizonDt = new Date(Date.UTC(startYear, startMonth0 + 12, 0));
  const endHorizonIso = formatIsoDate(endHorizonDt);

  for (const s of active) {
    const inBase = convertCurrency(s.amount, s.currency, baseCurrency, exchangeRates);
    for (let step = 0; step < 80; step += 1) {
      const occ = occurrenceAtStep(s.next_billing_date, s.billing_cycle, step);
      if (occ > endHorizonIso) break;
      const bucket = forecastMap.get(occ.slice(0, 7));
      if (bucket) {
        bucket.actual += inBase;
        bucket.count += 1;
      }
    }
  }

  let runningCumulative = 0;
  const forecast12m: ForecastMonthItem[] = Array.from(forecastMap.entries()).map(([month, info]) => {
    runningCumulative += info.actual;
    const mNum = Number(month.slice(5, 7));
    return {
      month,
      label: MONTH_LABELS_RU[mNum] || month,
      actual_total: round2(info.actual),
      normalized_total: monthlyTotal,
      cumulative_total: round2(runningCumulative),
      charges_count: info.count,
    };
  });

  return {
    base_currency: baseCurrency,
    monthly_total: monthlyTotal,
    yearly_total: yearlyTotal,
    monthly_budget: round2(monthlyBudget),
    budget_usage_pct: budgetPct,
    active_count: active.length,
    paused_count: paused.length,
    upcoming_7d_total: upcoming7Total,
    upcoming_7d_count: upcoming7.length,
    upcoming_7d_items: upcoming7,
    upcoming_30d_items: upcoming30,
    upcoming_90d_items: upcoming90,
    overdue_count: overdue.length,
    overdue_total: overdueTotal,
    top_category: topCategory,
    by_category: byCategory,
    forecast_12m: forecast12m,
  };
}

export function buildDemoSubscriptions(todayIso: string = todayIsoDate()): SubscriptionPayload[] {
  const baseDt = parseIsoDate(todayIso);
  const inDays = (days: number) => formatIsoDate(new Date(baseDt.getTime() + days * 86_400_000));
  return [
    { name: 'iCloud+ 2 ТБ', category: 'Облако', amount: 599, currency: 'RUB', billing_cycle: 'monthly', next_billing_date: inDays(1), status: 'active', payment_method: 'Мир *8821', color: '#0ea5e9', icon: 'cloud', url: 'https://www.icloud.com', notes: 'Семейный доступ', auto_renew: true },
    { name: 'ChatGPT Plus', category: 'AI и разработка', amount: 20, currency: 'USD', billing_cycle: 'monthly', next_billing_date: inDays(2), status: 'active', payment_method: 'Visa *4242', color: '#10a37f', icon: 'sparkles', url: 'https://chatgpt.com', notes: 'Рабочий ассистент', auto_renew: true },
    { name: 'GitHub Copilot', category: 'AI и разработка', amount: 10, currency: 'USD', billing_cycle: 'monthly', next_billing_date: inDays(5), status: 'active', payment_method: 'Visa *4242', color: '#6e40c9', icon: 'code', url: 'https://github.com/features/copilot', notes: 'IDE', auto_renew: true },
    { name: 'Яндекс Плюс', category: 'Стриминг', amount: 399, currency: 'RUB', billing_cycle: 'monthly', next_billing_date: inDays(6), status: 'active', payment_method: 'Мир *8821', color: '#f59e0b', icon: 'tv', url: 'https://plus.yandex.ru', notes: 'Музыка и кино', auto_renew: true },
    { name: 'Spotify', category: 'Музыка', amount: 10.99, currency: 'EUR', billing_cycle: 'monthly', next_billing_date: inDays(12), status: 'active', payment_method: 'Mastercard *1904', color: '#1db954', icon: 'music', url: 'https://open.spotify.com', notes: 'Individual', auto_renew: true },
    { name: 'Netflix Standard', category: 'Стриминг', amount: 15.49, currency: 'EUR', billing_cycle: 'monthly', next_billing_date: inDays(16), status: 'active', payment_method: 'Mastercard *1904', color: '#e50914', icon: 'film', url: 'https://www.netflix.com', notes: 'Full HD', auto_renew: true },
    { name: 'World Class Онлайн', category: 'Фитнес', amount: 1990, currency: 'RUB', billing_cycle: 'monthly', next_billing_date: inDays(19), status: 'active', payment_method: 'СБП', color: '#ec4899', icon: 'dumbbell', url: 'https://www.worldclass.ru', notes: 'Тренировки', auto_renew: true },
    { name: 'Notion Plus', category: 'Продуктивность', amount: 120, currency: 'USD', billing_cycle: 'yearly', next_billing_date: inDays(22), status: 'active', payment_method: 'Visa *4242', color: '#6366f1', icon: 'file-text', url: 'https://www.notion.so', notes: 'База знаний', auto_renew: true },
    { name: 'Figma Professional', category: 'Продуктивность', amount: 45, currency: 'USD', billing_cycle: 'quarterly', next_billing_date: inDays(27), status: 'active', payment_method: 'Visa *4242', color: '#f24e1e', icon: 'pen-tool', url: 'https://www.figma.com', notes: 'Дизайн', auto_renew: true },
    { name: 'Кинопоиск HD', category: 'Стриминг', amount: 2990, currency: 'RUB', billing_cycle: 'yearly', next_billing_date: inDays(48), status: 'active', payment_method: 'Мир *8821', color: '#ff5500', icon: 'clapperboard', url: 'https://hd.kinopoisk.ru', notes: 'Годовой план', auto_renew: true },
    { name: 'Readwise', category: 'Новости', amount: 7.99, currency: 'USD', billing_cycle: 'monthly', next_billing_date: inDays(35), status: 'paused', payment_method: 'Visa *4242', color: '#d97706', icon: 'book-open', url: 'https://readwise.io', notes: 'На паузе', auto_renew: false },
    { name: 'PlayStation Plus', category: 'Игры', amount: 64.99, currency: 'EUR', billing_cycle: 'quarterly', next_billing_date: inDays(62), status: 'paused', payment_method: 'Mastercard *1904', color: '#8b5cf6', icon: 'gamepad-2', url: 'https://www.playstation.com/ps-plus', notes: 'На паузе', auto_renew: false },
  ];
}

function invertRatesMap(raw: Record<string, unknown>, baseCode: string): Record<string, number> {
  const out: Record<string, number> = { [baseCode]: 1.0 };
  for (const [k, v] of Object.entries(raw)) {
    const code = k.trim().toUpperCase();
    const num = Number(v);
    if (!code || code === baseCode || !Number.isFinite(num) || num <= 0) continue;
    const inv = round6(1 / num);
    if (inv > 0) out[code] = inv;
  }
  return out;
}

export async function fetchLatestFxRates(
  baseCurrency: string
): Promise<{ source: string; rates: Record<string, number> }> {
  const baseCode = baseCurrency.trim().toUpperCase();
  const errors: string[] = [];

  try {
    const resp = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(baseCode)}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { result?: string; rates?: Record<string, unknown> };
    if (data.result === 'success' && data.rates) {
      return { source: 'open.er-api.com', rates: invertRatesMap(data.rates, baseCode) };
    }
    throw new Error('empty rates');
  } catch (err) {
    errors.push(`open.er-api.com: ${String(err)}`);
  }

  try {
    const lower = baseCode.toLowerCase();
    const resp = await fetch(
      `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(lower)}.json`
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as Record<string, Record<string, unknown>>;
    if (data[lower]) {
      return { source: 'fawazahmed0/currency-api', rates: invertRatesMap(data[lower], baseCode) };
    }
    throw new Error('empty fallback rates');
  } catch (err) {
    errors.push(`fawazahmed0: ${String(err)}`);
  }

  throw new Error(`Не удалось загрузить курсы валют (${errors.join('; ')})`);
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CSV_HEADERS = [
  'name',
  'category',
  'amount',
  'currency',
  'billing_cycle',
  'next_billing_date',
  'status',
  'payment_method',
  'color',
  'icon',
  'url',
  'notes',
  'auto_renew',
];

export function exportSubscriptionsToCsv(subs: RawSubscriptionRow[]): string {
  const lines = [CSV_HEADERS.join(',')];
  for (const s of subs) {
    lines.push(
      [
        s.name,
        s.category,
        s.amount,
        s.currency,
        s.billing_cycle,
        s.next_billing_date,
        s.status,
        s.payment_method,
        s.color,
        s.icon,
        s.url,
        s.notes,
        s.auto_renew ? 'true' : 'false',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\n');
}

export function generateCsvTemplate(): string {
  return (
    '\uFEFF' +
    CSV_HEADERS.join(',') +
    '\n' +
    'Spotify,Музыка,9.99,USD,monthly,2027-01-15,active,Visa *4242,#1db954,music,https://open.spotify.com,Demo row,true\n'
  );
}
