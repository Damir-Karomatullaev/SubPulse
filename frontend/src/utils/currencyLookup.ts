export interface ResolvedCurrencyMeta {
  code: string;
  name: string;
  symbol: string;
  hasDistinctSymbol: boolean;
}

const FALLBACK_ISO_CODES: string[] = [
  'RUB', 'USD', 'EUR', 'KZT', 'TRY', 'GBP', 'AED', 'GEL', 'BYN', 'UZS',
  'AMD', 'AZN', 'KGS', 'TJS', 'UAH', 'PLN', 'THB', 'CNY', 'JPY', 'CHF',
  'CAD', 'AUD', 'NZD', 'KRW', 'INR', 'BRL', 'MXN', 'SGD', 'HKD', 'ILS',
  'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'BGN', 'VND', 'IDR', 'MYR',
  'PHP', 'ZAR', 'EGP', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'RSD', 'MDL',
  'TMT', 'MNT', 'CLP', 'COP', 'PEN', 'ARS', 'TWD', 'PKR', 'BDT', 'LKR',
  'MAD', 'TND', 'NGN', 'KES', 'ISK', 'ALL', 'BAM', 'MKD',
];

const POPULAR_ORDER: string[] = [
  'UZS', 'KZT', 'AMD', 'GEL', 'TRY', 'BYN', 'PLN', 'THB', 'CNY', 'GBP',
  'AED', 'JPY', 'CHF', 'UAH', 'AZN', 'KGS', 'USD', 'EUR', 'RUB',
];

function capitalizeFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

let cachedDisplayNames: Intl.DisplayNames | null | undefined;

function getDisplayNamesRu(): Intl.DisplayNames | null {
  if (cachedDisplayNames !== undefined) return cachedDisplayNames;
  try {
    cachedDisplayNames = new Intl.DisplayNames(['ru'], { type: 'currency' });
  } catch {
    cachedDisplayNames = null;
  }
  return cachedDisplayNames;
}

export function getCurrencyNameRu(rawCode: string): string {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return '';
  const dn = getDisplayNamesRu();
  if (!dn) return '';
  try {
    const label = dn.of(code);
    if (!label || label.toUpperCase() === code) return '';
    return capitalizeFirst(label);
  } catch {
    return '';
  }
}

export function getCurrencySymbolIntl(rawCode: string): {
  symbol: string;
  hasDistinctSymbol: boolean;
} {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    return { symbol: code, hasDistinctSymbol: false };
  }

  for (const currencyDisplay of ['narrowSymbol', 'symbol'] as const) {
    try {
      const parts = new Intl.NumberFormat('ru-RU', {
        style: 'currency',
        currency: code,
        currencyDisplay,
      }).formatToParts(0);
      const sym = parts.find((p) => p.type === 'currency')?.value?.trim();
      if (sym && sym.toUpperCase() !== code) {
        return { symbol: sym, hasDistinctSymbol: true };
      }
    } catch {
      // ignore invalid currency code for Intl
    }
  }

  // Fallback to ISO code itself when no dedicated symbol exists (e.g. UZS -> "UZS" or "сўм")
  return { symbol: code, hasDistinctSymbol: false };
}

export function getCurrencyMetaFromIntl(rawCode: string): ResolvedCurrencyMeta {
  const code = rawCode.trim().toUpperCase();
  const name = getCurrencyNameRu(code);
  const { symbol, hasDistinctSymbol } = getCurrencySymbolIntl(code);
  return {
    code,
    name,
    symbol,
    hasDistinctSymbol,
  };
}

let cachedCatalog: ResolvedCurrencyMeta[] | null = null;

export function getCurrencyCatalog(): ResolvedCurrencyMeta[] {
  if (cachedCatalog) return cachedCatalog;

  let allCodes: string[] = [];
  const intlAny = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };
  if (typeof intlAny.supportedValuesOf === 'function') {
    try {
      allCodes = intlAny.supportedValuesOf('currency');
    } catch {
      allCodes = [];
    }
  }

  const codeSet = new Set<string>([
    ...POPULAR_ORDER,
    ...FALLBACK_ISO_CODES,
    ...allCodes.map((c) => c.toUpperCase()),
  ]);

  const items: ResolvedCurrencyMeta[] = [];
  for (const code of codeSet) {
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const meta = getCurrencyMetaFromIntl(code);
    if (!meta.name) continue;
    items.push(meta);
  }

  const rank = new Map<string, number>();
  POPULAR_ORDER.forEach((c, idx) => rank.set(c, idx));

  items.sort((a, b) => {
    const ra = rank.has(a.code) ? (rank.get(a.code) as number) : 9999;
    const rb = rank.has(b.code) ? (rank.get(b.code) as number) : 9999;
    if (ra !== rb) return ra - rb;
    return a.code.localeCompare(b.code);
  });

  cachedCatalog = items;
  return items;
}

export function searchCurrencyCatalog(
  query: string,
  excludeCodes: Set<string>,
  limit = 8
): ResolvedCurrencyMeta[] {
  const catalog = getCurrencyCatalog().filter((item) => !excludeCodes.has(item.code));
  const q = query.trim().toLowerCase();
  if (!q) {
    return catalog.slice(0, limit);
  }

  const scored: Array<{ item: ResolvedCurrencyMeta; score: number }> = [];
  for (const item of catalog) {
    const codeL = item.code.toLowerCase();
    const nameL = item.name.toLowerCase();
    const symL = item.symbol.toLowerCase();

    let score = 0;
    if (codeL === q) score = 100;
    else if (codeL.startsWith(q)) score = 80;
    else if (nameL.startsWith(q)) score = 70;
    else if (nameL.split(/\s+/).some((word) => word.startsWith(q))) score = 60;
    else if (codeL.includes(q)) score = 45;
    else if (nameL.includes(q)) score = 35;
    else if (symL === q) score = 30;

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.code.localeCompare(b.item.code));
  return scored.slice(0, limit).map((s) => s.item);
}
