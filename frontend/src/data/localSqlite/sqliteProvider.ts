import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import type {
  AndroidPairingInfo,
  AppSettings,
  BillingCycle,
  CsvImportResult,
  CurrencyCreatePayload,
  CurrencyItem,
  CurrencyListResponse,
  CurrencyRateLookupResponse,
  CurrencyUpdatePayload,
  DashboardLayoutResponse,
  DashboardSummary,
  DashboardWidgetConfig,
  DemoResetResponse,
  HealthResponse,
  MarkPaidResponse,
  PaymentHistoryItem,
  PaymentHistoryListResponse,
  PaymentMonthSummary,
  RatesRefreshResponse,
  Subscription,
  SubscriptionFilters,
  SubscriptionPayload,
  SubscriptionTemplate,
  SubscriptionsListResponse,
  SyncImportFileResponse,
  SyncMergeStats,
  SyncQrPayload,
  SyncStatusResponse,
  TemplatePayload,
} from '../../types';
import { ANDROID_SQLITE_SCHEMA_SQL } from '../schema';
import {
  b64uDecode,
  b64uEncode,
  decryptBundleEnvelope,
  deriveEcdhPairingKey,
  deriveKeyFromPassphrase,
  encryptBundleEnvelope,
  generateEcdhP256KeyPair,
  normalizePairCode,
} from '../syncCrypto';
import type {
  EncryptedEnvelope,
  SyncBundle,
  SyncCurrencyRecord,
  SyncPaymentRecord,
  SyncSettingsPayload,
  SyncSnapshotFile,
  SyncSubscriptionRecord,
  SyncTemplateRecord,
} from '../types';
import { SYNC_SCHEMA_VERSION, SYNC_SNAPSHOT_FORMAT } from '../types';
import {
  DEFAULT_BASE_CURRENCY,
  DEFAULT_CURRENCY_META,
  DEFAULT_LOCAL_DASHBOARD_LAYOUT,
  DEFAULT_MONTHLY_BUDGET,
  DEFAULT_TEMPLATES,
  MONTH_LABELS_RU_FULL,
  buildDashboardSummary,
  buildDemoSubscriptions,
  computeRolloverPlan,
  convertCurrency,
  enrichSubscription,
  exportSubscriptionsToCsv,
  fetchLatestFxRates,
  generateCsvTemplate,
  newUuid,
  occurrenceAtStep,
  round2,
  round6,
  todayIsoDate,
  utcNowIsoMs,
  type RawSubscriptionRow,
} from './logic';
import { mergeSyncBundle, type MergeStoreState } from './merge';

const DB_NAME = 'subpulse';
const PAIRING_STORAGE_KEY = 'subpulse_mac_pairing_v1';

export class SyncRevokedError extends Error {
  constructor(message = 'Устройство отвязано на Mac') {
    super(message);
    this.name = 'SyncRevokedError';
  }
}

export class SyncOfflineError extends Error {
  constructor(message = 'Офлайн — синхронизируется при подключении к Wi-Fi') {
    super(message);
    this.name = 'SyncOfflineError';
  }
}

export function getSavedMacPairing(): AndroidPairingInfo | null {
  try {
    const raw = localStorage.getItem(PAIRING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AndroidPairingInfo>;
    if (!parsed.mac_host || !parsed.port || !parsed.device_token || !parsed.device_key) {
      return null;
    }
    return parsed as AndroidPairingInfo;
  } catch {
    return null;
  }
}

export function saveMacPairing(info: AndroidPairingInfo): void {
  localStorage.setItem(PAIRING_STORAGE_KEY, JSON.stringify(info));
}

export function clearMacPairing(): void {
  localStorage.removeItem(PAIRING_STORAGE_KEY);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 3800): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function mapSubRow(r: Record<string, unknown>): RawSubscriptionRow {
  return {
    id: Number(r.id),
    name: String(r.name),
    category: String(r.category || 'Другое'),
    amount: Number(r.amount),
    currency: String(r.currency).toUpperCase(),
    billing_cycle: String(r.billing_cycle) as BillingCycle,
    next_billing_date: String(r.next_billing_date),
    status: String(r.status) === 'paused' ? 'paused' : 'active',
    payment_method: String(r.payment_method || ''),
    color: String(r.color || '#6366f1'),
    icon: String(r.icon || ''),
    url: String(r.url || ''),
    notes: String(r.notes || ''),
    auto_renew: Boolean(Number(r.auto_renew)),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapTemplateRow(r: Record<string, unknown>): SubscriptionTemplate {
  return {
    id: Number(r.id),
    name: String(r.name),
    category: String(r.category || 'Другое'),
    amount: round2(Number(r.amount)),
    currency: String(r.currency).toUpperCase(),
    billing_cycle: String(r.billing_cycle) as BillingCycle,
    color: String(r.color || '#0a84ff'),
    icon: String(r.icon || 'layers'),
    payment_method: String(r.payment_method || ''),
    url: String(r.url || ''),
    notes: String(r.notes || ''),
    sort_order: Number(r.sort_order || 0),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapPaymentRow(r: Record<string, unknown>): PaymentHistoryItem {
  return {
    id: Number(r.id),
    subscription_id: r.subscription_id === null || r.subscription_id === undefined ? null : Number(r.subscription_id),
    subscription_name: String(r.subscription_name),
    category: String(r.category || 'Другое'),
    color: String(r.color || '#6366f1'),
    icon: String(r.icon || 'layers'),
    amount: round2(Number(r.amount)),
    currency: String(r.currency).toUpperCase(),
    converted_amount: round2(Number(r.converted_amount)),
    base_currency: String(r.base_currency).toUpperCase(),
    billing_date: String(r.billing_date),
    source: String(r.source) === 'manual' ? 'manual' : 'auto',
    created_at: String(r.created_at),
  };
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = Number(m);
  if (idx >= 1 && idx <= 12) return `${MONTH_LABELS_RU_FULL[idx]} ${y}`;
  return monthKey;
}

class LocalSqliteDataProvider {
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private initPromise: Promise<SQLiteDBConnection> | null = null;

  private async ensureDb(): Promise<SQLiteDBConnection> {
    if (this.db) return this.db;
    if (!this.initPromise) {
      this.initPromise = this.openAndInit();
    }
    try {
      this.db = await this.initPromise;
      return this.db;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  private async openAndInit(): Promise<SQLiteDBConnection> {
    const conn = await this.sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
    await conn.open();
    await conn.execute(ANDROID_SQLITE_SCHEMA_SQL);

    const now = utcNowIsoMs();
    const stateRes = await conn.query('SELECT device_id FROM sync_state WHERE id = 1');
    let deviceId = stateRes.values?.[0]?.device_id ? String(stateRes.values[0].device_id) : '';
    if (!deviceId) {
      deviceId = newUuid();
      await conn.run(
        `INSERT OR IGNORE INTO sync_state (id, device_id, device_name, schema_version) VALUES (1, ?, 'Android', 1)`,
        [deviceId]
      );
    }

    const defaultRatesJson = JSON.stringify({ RUB: 1.0, USD: 92.0, EUR: 100.0 });
    await conn.run(
      `INSERT OR IGNORE INTO settings (
        id, base_currency, monthly_budget, exchange_rates, updated_at,
        rates_last_updated_at, rates_last_source, dashboard_layout_json,
        budget_updated_at, budget_updated_by, rates_meta_updated_at, rates_meta_updated_by,
        layout_updated_at, layout_updated_by
      ) VALUES (1, ?, ?, ?, ?, '', 'manual', '', ?, ?, ?, ?, ?, ?)`,
      [DEFAULT_BASE_CURRENCY, DEFAULT_MONTHLY_BUDGET, defaultRatesJson, now, now, deviceId, now, deviceId, now, deviceId]
    );

    const curCount = Number((await conn.query('SELECT COUNT(*) AS cnt FROM currencies')).values?.[0]?.cnt || 0);
    if (curCount === 0) {
      for (const cur of DEFAULT_CURRENCY_META) {
        await conn.run(
          `INSERT OR IGNORE INTO currencies (
            code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at, updated_by, deleted_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, NULL)`,
          [cur.code, cur.name, cur.symbol, cur.rate_to_base, cur.sort_order, now, now, deviceId]
        );
      }
    }

    const tplCount = Number((await conn.query('SELECT COUNT(*) AS cnt FROM templates WHERE deleted_at IS NULL')).values?.[0]?.cnt || 0);
    if (tplCount === 0) {
      for (let i = 0; i < DEFAULT_TEMPLATES.length; i += 1) {
        const t = DEFAULT_TEMPLATES[i];
        await conn.run(
          `INSERT INTO templates (
            uuid, name, category, amount, currency, billing_cycle, color, icon,
            payment_method, url, notes, sort_order, created_at, updated_at, updated_by, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, '', ?, ?, ?, ?, NULL)`,
          [newUuid(), t.name, t.category, t.amount, t.currency, t.billing_cycle, t.color, t.icon, t.url, i, now, now, deviceId]
        );
      }
    }

    const subCount = Number((await conn.query('SELECT COUNT(*) AS cnt FROM subscriptions')).values?.[0]?.cnt || 0);
    if (subCount === 0) {
      const demos = buildDemoSubscriptions();
      for (const item of demos) {
        await conn.run(
          `INSERT INTO subscriptions (
            uuid, name, category, amount, currency, billing_cycle, next_billing_date, status,
            payment_method, color, icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
          [
            newUuid(),
            item.name,
            item.category,
            item.amount,
            item.currency,
            item.billing_cycle,
            item.next_billing_date,
            item.status,
            item.payment_method,
            item.color,
            item.icon,
            item.url,
            item.notes,
            item.auto_renew ? 1 : 0,
            now,
            now,
            deviceId,
          ]
        );
      }
    }

    await this.runAutoRolloverWithConn(conn);
    return conn;
  }

  private async getDeviceId(conn: SQLiteDBConnection): Promise<string> {
    const res = await conn.query('SELECT device_id FROM sync_state WHERE id = 1');
    return String(res.values?.[0]?.device_id || 'android');
  }

  private async getRatesMap(conn: SQLiteDBConnection, baseCurrency?: string): Promise<Record<string, number>> {
    const base = baseCurrency || (await this.getSettingsInternal(conn)).base_currency;
    const res = await conn.query('SELECT code, rate_to_base FROM currencies WHERE deleted_at IS NULL');
    const rates: Record<string, number> = {};
    for (const r of res.values || []) {
      const code = String(r.code).toUpperCase();
      const val = round6(Number(r.rate_to_base));
      rates[code] = code === base ? 1.0 : val > 0 ? val : 1.0;
    }
    rates[base] = 1.0;
    return rates;
  }

  private async getSettingsInternal(conn: SQLiteDBConnection): Promise<AppSettings> {
    const row = (await conn.query('SELECT * FROM settings WHERE id = 1')).values?.[0];
    const base = String(row?.base_currency || DEFAULT_BASE_CURRENCY).toUpperCase();
    const curRes = await conn.query('SELECT code, rate_to_base FROM currencies WHERE deleted_at IS NULL');
    const rates: Record<string, number> = {};
    for (const r of curRes.values || []) {
      const c = String(r.code).toUpperCase();
      rates[c] = c === base ? 1.0 : round6(Number(r.rate_to_base)) || 1.0;
    }
    rates[base] = 1.0;
    return {
      base_currency: base,
      monthly_budget: round2(Number(row?.monthly_budget ?? DEFAULT_MONTHLY_BUDGET)),
      exchange_rates: rates,
      rates_last_updated_at: String(row?.rates_last_updated_at || ''),
      rates_last_source: String(row?.rates_last_source || 'manual'),
    };
  }

  private async runAutoRolloverWithConn(conn: SQLiteDBConnection): Promise<void> {
    const today = todayIsoDate();
    const settings = await this.getSettingsInternal(conn);
    const deviceId = await this.getDeviceId(conn);
    const rows = (
      await conn.query(
        `SELECT * FROM subscriptions WHERE status = 'active' AND auto_renew = 1 AND deleted_at IS NULL AND next_billing_date < ?`,
        [today]
      )
    ).values || [];

    for (const r of rows) {
      const sub = mapSubRow(r);
      const subUuid = String(r.uuid || '');
      const plan = computeRolloverPlan(sub.next_billing_date, sub.billing_cycle, today);
      const converted = Math.max(
        0,
        round2(convertCurrency(sub.amount, sub.currency, settings.base_currency, settings.exchange_rates))
      );
      const now = utcNowIsoMs();
      for (const occ of plan.passedDates) {
        await conn.run(
          `INSERT OR IGNORE INTO payment_history (
            uuid, subscription_id, subscription_uuid, subscription_name, category, color, icon,
            amount, currency, converted_amount, base_currency, billing_date, source,
            created_at, updated_at, updated_by, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?, ?, ?, NULL)`,
          [
            newUuid(),
            sub.id,
            subUuid || null,
            sub.name,
            sub.category,
            sub.color,
            sub.icon || 'layers',
            round2(sub.amount),
            sub.currency,
            converted,
            settings.base_currency,
            occ,
            now,
            now,
            deviceId,
          ]
        );
      }
      if (plan.nextBillingDate !== sub.next_billing_date) {
        await conn.run(
          'UPDATE subscriptions SET next_billing_date = ?, updated_at = ?, updated_by = ? WHERE id = ?',
          [plan.nextBillingDate, now, deviceId, sub.id]
        );
      }
    }
  }

  async getHealth(): Promise<HealthResponse> {
    const conn = await this.ensureDb();
    const cnt = Number(
      (await conn.query('SELECT COUNT(*) AS cnt FROM subscriptions WHERE deleted_at IS NULL')).values?.[0]?.cnt || 0
    );
    return { status: 'ok', db: 'sqlite-android', subscriptions_count: cnt };
  }

  async getDashboardSummary(): Promise<DashboardSummary> {
    const conn = await this.ensureDb();
    await this.runAutoRolloverWithConn(conn);
    const settings = await this.getSettingsInternal(conn);
    const rows = (await conn.query('SELECT * FROM subscriptions WHERE deleted_at IS NULL')).values || [];
    return buildDashboardSummary(
      rows.map(mapSubRow),
      settings.base_currency,
      settings.monthly_budget,
      settings.exchange_rates
    );
  }

  async getSubscriptions(filters: Partial<SubscriptionFilters> = {}): Promise<SubscriptionsListResponse> {
    const conn = await this.ensureDb();
    await this.runAutoRolloverWithConn(conn);
    const settings = await this.getSettingsInternal(conn);
    const rows = (await conn.query('SELECT * FROM subscriptions WHERE deleted_at IS NULL')).values || [];
    let items = rows.map((r) => enrichSubscription(mapSubRow(r), settings.base_currency, settings.exchange_rates));

    if (filters.status && filters.status !== 'all') {
      items = items.filter((s) => s.status === filters.status);
    }
    if (filters.category) {
      items = items.filter((s) => s.category === filters.category);
    }
    if (filters.currency) {
      const code = filters.currency.toUpperCase();
      items = items.filter((s) => s.currency === code);
    }
    if (filters.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      items = items.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.notes.toLowerCase().includes(q) ||
          s.payment_method.toLowerCase().includes(q)
      );
    }

    const dir = filters.sort_dir === 'desc' ? -1 : 1;
    const by = filters.sort_by || 'next_billing_date';
    items.sort((a, b) => {
      if (by === 'name') return a.name.localeCompare(b.name) * dir;
      if (by === 'category') return a.category.localeCompare(b.category) * dir;
      if (by === 'amount_in_base') return (a.amount_in_base - b.amount_in_base) * dir;
      if (by === 'monthly_equivalent') return (a.monthly_equivalent - b.monthly_equivalent) * dir;
      if (by === 'created_at') return a.created_at.localeCompare(b.created_at) * dir;
      return a.next_billing_date.localeCompare(b.next_billing_date) * dir;
    });

    return { items, total: items.length, base_currency: settings.base_currency };
  }

  async getSubscription(id: number): Promise<Subscription> {
    const conn = await this.ensureDb();
    const settings = await this.getSettingsInternal(conn);
    const row = (await conn.query('SELECT * FROM subscriptions WHERE id = ? AND deleted_at IS NULL', [id])).values?.[0];
    if (!row) throw new Error('Подписка не найдена');
    return enrichSubscription(mapSubRow(row), settings.base_currency, settings.exchange_rates);
  }

  async createSubscription(payload: SubscriptionPayload): Promise<Subscription> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const res = await conn.run(
      `INSERT INTO subscriptions (
        uuid, name, category, amount, currency, billing_cycle, next_billing_date, status,
        payment_method, color, icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        newUuid(),
        payload.name.trim(),
        payload.category || 'Другое',
        round2(payload.amount),
        payload.currency.toUpperCase(),
        payload.billing_cycle,
        payload.next_billing_date,
        payload.status || 'active',
        payload.payment_method || '',
        payload.color || '#6366f1',
        payload.icon || '',
        payload.url || '',
        payload.notes || '',
        payload.auto_renew ? 1 : 0,
        now,
        now,
        deviceId,
      ]
    );
    const newId = Number(res.changes?.lastId);
    return this.getSubscription(newId);
  }

  async updateSubscription(id: number, payload: Partial<SubscriptionPayload>): Promise<Subscription> {
    const conn = await this.ensureDb();
    const existing = await this.getSubscription(id);
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      `UPDATE subscriptions SET
        name = ?, category = ?, amount = ?, currency = ?, billing_cycle = ?,
        next_billing_date = ?, status = ?, payment_method = ?, color = ?,
        icon = ?, url = ?, notes = ?, auto_renew = ?, updated_at = ?, updated_by = ?
      WHERE id = ? AND deleted_at IS NULL`,
      [
        payload.name ?? existing.name,
        payload.category ?? existing.category,
        round2(payload.amount ?? existing.amount),
        (payload.currency ?? existing.currency).toUpperCase(),
        payload.billing_cycle ?? existing.billing_cycle,
        payload.next_billing_date ?? existing.next_billing_date,
        payload.status ?? existing.status,
        payload.payment_method ?? existing.payment_method,
        payload.color ?? existing.color,
        payload.icon ?? existing.icon,
        payload.url ?? existing.url,
        payload.notes ?? existing.notes,
        (payload.auto_renew ?? existing.auto_renew) ? 1 : 0,
        now,
        deviceId,
        id,
      ]
    );
    return this.getSubscription(id);
  }

  async deleteSubscription(id: number): Promise<{ deleted: boolean; id: number }> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      'UPDATE subscriptions SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL',
      [now, now, deviceId, id]
    );
    await conn.run('UPDATE payment_history SET subscription_id = NULL WHERE subscription_id = ?', [id]);
    return { deleted: true, id };
  }

  async toggleSubscriptionStatus(id: number): Promise<Subscription> {
    const existing = await this.getSubscription(id);
    return this.updateSubscription(id, {
      status: existing.status === 'active' ? 'paused' : 'active',
    });
  }

  async markSubscriptionPaid(id: number): Promise<MarkPaidResponse> {
    const conn = await this.ensureDb();
    const rawRow = (await conn.query('SELECT * FROM subscriptions WHERE id = ? AND deleted_at IS NULL', [id])).values?.[0];
    if (!rawRow) throw new Error('Подписка не найдена');
    const sub = mapSubRow(rawRow);
    const subUuid = String(rawRow.uuid || '');
    const settings = await this.getSettingsInternal(conn);
    const deviceId = await this.getDeviceId(conn);
    const now = utcNowIsoMs();
    const converted = Math.max(
      0,
      round2(convertCurrency(sub.amount, sub.currency, settings.base_currency, settings.exchange_rates))
    );

    const existingPay = (
      await conn.query('SELECT * FROM payment_history WHERE subscription_id = ? AND billing_date = ?', [
        sub.id,
        sub.next_billing_date,
      ])
    ).values?.[0];

    let payment: PaymentHistoryItem;
    let created = false;
    if (existingPay && !existingPay.deleted_at) {
      payment = mapPaymentRow(existingPay);
    } else if (existingPay) {
      await conn.run(
        `UPDATE payment_history SET
          subscription_uuid = COALESCE(?, subscription_uuid), subscription_name = ?, category = ?,
          color = ?, icon = ?, amount = ?, currency = ?, converted_amount = ?, base_currency = ?,
          source = 'manual', updated_at = ?, updated_by = ?, deleted_at = NULL
        WHERE id = ?`,
        [
          subUuid || null,
          sub.name,
          sub.category,
          sub.color,
          sub.icon || 'layers',
          round2(sub.amount),
          sub.currency,
          converted,
          settings.base_currency,
          now,
          deviceId,
          Number(existingPay.id),
        ]
      );
      const updated = (await conn.query('SELECT * FROM payment_history WHERE id = ?', [Number(existingPay.id)])).values?.[0];
      payment = mapPaymentRow(updated!);
      created = true;
    } else {
      const ins = await conn.run(
        `INSERT INTO payment_history (
          uuid, subscription_id, subscription_uuid, subscription_name, category, color, icon,
          amount, currency, converted_amount, base_currency, billing_date, source,
          created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, NULL)`,
        [
          newUuid(),
          sub.id,
          subUuid || null,
          sub.name,
          sub.category,
          sub.color,
          sub.icon || 'layers',
          round2(sub.amount),
          sub.currency,
          converted,
          settings.base_currency,
          sub.next_billing_date,
          now,
          now,
          deviceId,
        ]
      );
      const row = (await conn.query('SELECT * FROM payment_history WHERE id = ?', [Number(ins.changes?.lastId)])).values?.[0];
      payment = mapPaymentRow(row!);
      created = true;
    }

    const nextDate = occurrenceAtStep(sub.next_billing_date, sub.billing_cycle, 1);
    await conn.run(
      'UPDATE subscriptions SET next_billing_date = ?, updated_at = ?, updated_by = ? WHERE id = ?',
      [nextDate, now, deviceId, sub.id]
    );
    const updatedSub = await this.getSubscription(sub.id);
    return { subscription: updatedSub, payment, created };
  }

  async getPayments(month?: string): Promise<PaymentHistoryListResponse> {
    const conn = await this.ensureDb();
    await this.runAutoRolloverWithConn(conn);
    const settings = await this.getSettingsInternal(conn);
    const allRows = (
      await conn.query('SELECT * FROM payment_history WHERE deleted_at IS NULL ORDER BY billing_date DESC, id DESC')
    ).values || [];
    const all = allRows.map(mapPaymentRow);

    const amountInBase = (p: PaymentHistoryItem) =>
      p.base_currency === settings.base_currency
        ? p.converted_amount
        : convertCurrency(p.amount, p.currency, settings.base_currency, settings.exchange_rates);

    const buckets = new Map<string, { count: number; total: number }>();
    for (const p of all) {
      const mKey = p.billing_date.slice(0, 7);
      const b = buckets.get(mKey) ?? { count: 0, total: 0 };
      b.count += 1;
      b.total += amountInBase(p);
      buckets.set(mKey, b);
    }
    const months: PaymentMonthSummary[] = Array.from(buckets.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([m, b]) => ({
        month: m,
        label: formatMonthLabel(m),
        count: b.count,
        total_converted: round2(b.total),
      }));

    const items = month ? all.filter((p) => p.billing_date.startsWith(`${month}-`)) : all;
    const totalConverted = round2(items.reduce((sum, p) => sum + amountInBase(p), 0));
    return {
      base_currency: settings.base_currency,
      items,
      total_count: items.length,
      total_converted: totalConverted,
      months,
    };
  }

  async deletePayment(id: number): Promise<{ deleted: boolean; id: number }> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      'UPDATE payment_history SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL',
      [now, now, deviceId, id]
    );
    return { deleted: true, id };
  }

  async exportCsv(): Promise<boolean> {
    const conn = await this.ensureDb();
    const rows = (await conn.query('SELECT * FROM subscriptions WHERE deleted_at IS NULL ORDER BY next_billing_date ASC')).values || [];
    const csv = exportSubscriptionsToCsv(rows.map(mapSubRow));
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'subpulse-subscriptions.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  async downloadTemplateCsv(): Promise<boolean> {
    const blob = new Blob([generateCsvTemplate()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'subpulse-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  async importCsv(file: File): Promise<CsvImportResult> {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return { imported: 0, skipped: 0, errors: ['Файл CSV пуст'], items: [] };
    }
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const items: Subscription[] = [];
    const errors: string[] = [];
    let skipped = 0;
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const rec: Record<string, string> = {};
      headers.forEach((h, idx) => {
        rec[h] = cols[idx] || '';
      });
      const amount = Number(rec.amount);
      if (!rec.name || !Number.isFinite(amount) || amount <= 0 || !rec.next_billing_date) {
        skipped += 1;
        errors.push(`Строка ${i + 1}: некорректные данные`);
        continue;
      }
      const created = await this.createSubscription({
        name: rec.name,
        category: rec.category || 'Другое',
        amount,
        currency: (rec.currency || 'RUB').toUpperCase(),
        billing_cycle: (rec.billing_cycle || 'monthly') as BillingCycle,
        next_billing_date: rec.next_billing_date,
        status: rec.status === 'paused' ? 'paused' : 'active',
        payment_method: rec.payment_method || '',
        color: rec.color || '#6366f1',
        icon: rec.icon || '',
        url: rec.url || '',
        notes: rec.notes || '',
        auto_renew: rec.auto_renew !== 'false' && rec.auto_renew !== '0',
      });
      items.push(created);
    }
    return { imported: items.length, skipped, errors, items };
  }

  async getSettings(): Promise<AppSettings> {
    const conn = await this.ensureDb();
    return this.getSettingsInternal(conn);
  }

  async updateSettings(payload: Partial<AppSettings>): Promise<AppSettings> {
    const conn = await this.ensureDb();
    const current = await this.getSettingsInternal(conn);
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const newBase = (payload.base_currency ?? current.base_currency).toUpperCase();
    const newBudget = round2(payload.monthly_budget ?? current.monthly_budget);

    if (newBase !== current.base_currency) {
      const targetRow = (
        await conn.query('SELECT rate_to_base FROM currencies WHERE code = ? AND deleted_at IS NULL', [newBase])
      ).values?.[0];
      const pivot = Number(targetRow?.rate_to_base || 1);
      if (pivot > 0) {
        const rows = (await conn.query('SELECT code, rate_to_base FROM currencies WHERE deleted_at IS NULL')).values || [];
        for (const r of rows) {
          const code = String(r.code).toUpperCase();
          const newRate = code === newBase ? 1.0 : Math.max(0.000001, round6(Number(r.rate_to_base) / pivot));
          await conn.run('UPDATE currencies SET rate_to_base = ?, updated_at = ?, updated_by = ? WHERE code = ?', [
            newRate,
            now,
            deviceId,
            code,
          ]);
        }
      }
    }

    const rates = await this.getRatesMap(conn, newBase);
    await conn.run(
      `UPDATE settings SET base_currency = ?, monthly_budget = ?, exchange_rates = ?,
        updated_at = ?, budget_updated_at = ?, budget_updated_by = ? WHERE id = 1`,
      [newBase, newBudget, JSON.stringify(rates), now, now, deviceId]
    );
    return this.getSettingsInternal(conn);
  }

  async resetDemo(): Promise<DemoResetResponse> {
    const conn = await this.ensureDb();
    await conn.run('DELETE FROM subscriptions');
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const demos = buildDemoSubscriptions();
    for (const item of demos) {
      await conn.run(
        `INSERT INTO subscriptions (
          uuid, name, category, amount, currency, billing_cycle, next_billing_date, status,
          payment_method, color, icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          newUuid(),
          item.name,
          item.category,
          item.amount,
          item.currency,
          item.billing_cycle,
          item.next_billing_date,
          item.status,
          item.payment_method,
          item.color,
          item.icon,
          item.url,
          item.notes,
          item.auto_renew ? 1 : 0,
          now,
          now,
          deviceId,
        ]
      );
    }
    return { reset: true, subscriptions_count: demos.length };
  }

  async getCurrencies(): Promise<CurrencyListResponse> {
    const conn = await this.ensureDb();
    const settings = await this.getSettingsInternal(conn);
    const subsCounts = new Map<string, number>();
    const tplCounts = new Map<string, number>();
    for (const r of (await conn.query('SELECT UPPER(currency) AS c, COUNT(*) AS cnt FROM subscriptions WHERE deleted_at IS NULL GROUP BY UPPER(currency)')).values || []) {
      subsCounts.set(String(r.c), Number(r.cnt));
    }
    for (const r of (await conn.query('SELECT UPPER(currency) AS c, COUNT(*) AS cnt FROM templates WHERE deleted_at IS NULL GROUP BY UPPER(currency)')).values || []) {
      tplCounts.set(String(r.c), Number(r.cnt));
    }
    const rows = (await conn.query('SELECT * FROM currencies WHERE deleted_at IS NULL ORDER BY sort_order ASC, code ASC')).values || [];
    const items: CurrencyItem[] = rows.map((r) => {
      const code = String(r.code).toUpperCase();
      const isBase = code === settings.base_currency;
      return {
        code,
        name: String(r.name),
        symbol: String(r.symbol),
        rate_to_base: isBase ? 1.0 : round6(Number(r.rate_to_base)),
        is_manual: Boolean(Number(r.is_manual)),
        is_base: isBase,
        sort_order: Number(r.sort_order || 0),
        subscriptions_count: subsCounts.get(code) || 0,
        templates_count: tplCounts.get(code) || 0,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
      };
    });
    return {
      items,
      base_currency: settings.base_currency,
      rates_last_updated_at: settings.rates_last_updated_at,
      rates_last_source: settings.rates_last_source,
    };
  }

  async createCurrency(payload: CurrencyCreatePayload): Promise<CurrencyItem> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const code = payload.code.toUpperCase();
    const settings = await this.getSettingsInternal(conn);
    const rate = code === settings.base_currency ? 1.0 : round6(payload.rate_to_base);
    await conn.run(
      `INSERT OR REPLACE INTO currencies (
        code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at, updated_by, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [code, payload.name.trim(), payload.symbol.trim(), rate, payload.is_manual ? 1 : 0, payload.sort_order ?? 10, now, now, deviceId]
    );
    const list = await this.getCurrencies();
    return list.items.find((c) => c.code === code)!;
  }

  async updateCurrency(code: string, payload: CurrencyUpdatePayload): Promise<CurrencyItem> {
    const conn = await this.ensureDb();
    const norm = code.toUpperCase();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const list = await this.getCurrencies();
    const existing = list.items.find((c) => c.code === norm);
    if (!existing) throw new Error(`Валюта '${norm}' не найдена`);
    const nextRate = existing.is_base ? 1.0 : round6(payload.rate_to_base ?? existing.rate_to_base);
    const nextManual =
      payload.is_manual !== undefined
        ? payload.is_manual
        : payload.rate_to_base !== undefined
          ? true
          : existing.is_manual;
    await conn.run(
      `UPDATE currencies SET name = ?, symbol = ?, rate_to_base = ?, is_manual = ?, sort_order = ?, updated_at = ?, updated_by = ? WHERE code = ?`,
      [
        payload.name ?? existing.name,
        payload.symbol ?? existing.symbol,
        nextRate,
        nextManual ? 1 : 0,
        payload.sort_order ?? existing.sort_order,
        now,
        deviceId,
        norm,
      ]
    );
    const after = await this.getCurrencies();
    return after.items.find((c) => c.code === norm)!;
  }

  async deleteCurrency(
    code: string,
    rebindTemplates = false
  ): Promise<{ deleted: boolean; code: string; rebound_templates?: number; rebound_to?: string | null }> {
    const conn = await this.ensureDb();
    const norm = code.toUpperCase();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const list = await this.getCurrencies();
    const existing = list.items.find((c) => c.code === norm);
    if (!existing) throw new Error(`Валюта '${norm}' не найдена`);
    if (existing.is_base) throw new Error('Нельзя удалить базовую валюту');
    if (existing.subscriptions_count > 0) throw new Error(`Валюта используется в подписках (${existing.subscriptions_count})`);
    let rebound = 0;
    let reboundTo: string | null = null;
    if (existing.templates_count > 0) {
      if (!rebindTemplates) throw new Error(`Валюта используется в шаблонах (${existing.templates_count})`);
      reboundTo = list.base_currency;
      const res = await conn.run(
        'UPDATE templates SET currency = ?, updated_at = ?, updated_by = ? WHERE UPPER(currency) = ? AND deleted_at IS NULL',
        [reboundTo, now, deviceId, norm]
      );
      rebound = Number(res.changes?.changes || 0);
    }
    await conn.run(
      'UPDATE currencies SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE code = ?',
      [now, now, deviceId, norm]
    );
    return { deleted: true, code: norm, rebound_templates: rebound, rebound_to: reboundTo };
  }

  async refreshRates(overrideManual = false): Promise<RatesRefreshResponse> {
    const conn = await this.ensureDb();
    const list = await this.getCurrencies();
    const { source, rates } = await fetchLatestFxRates(list.base_currency);
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const updated: string[] = [];
    const skippedManual: string[] = [];
    const missing: string[] = [];

    for (const cur of list.items) {
      if (cur.is_base) continue;
      if (cur.is_manual && !overrideManual) {
        skippedManual.push(cur.code);
        continue;
      }
      const nextRate = rates[cur.code];
      if (!nextRate || nextRate <= 0) {
        missing.push(cur.code);
        continue;
      }
      await conn.run(
        'UPDATE currencies SET rate_to_base = ?, is_manual = 0, updated_at = ?, updated_by = ? WHERE code = ?',
        [round6(nextRate), now, deviceId, cur.code]
      );
      updated.push(cur.code);
    }

    const snapshot = await this.getRatesMap(conn, list.base_currency);
    await conn.run(
      `UPDATE settings SET rates_last_updated_at = ?, rates_last_source = ?, exchange_rates = ?,
        updated_at = ?, rates_meta_updated_at = ?, rates_meta_updated_by = ? WHERE id = 1`,
      [now, source, JSON.stringify(snapshot), now, now, deviceId]
    );
    const after = await this.getCurrencies();
    return {
      source,
      updated_at: now,
      base_currency: list.base_currency,
      updated,
      skipped_manual: skippedManual,
      missing,
      currencies: after.items,
    };
  }

  async lookupCurrencyRate(code: string): Promise<CurrencyRateLookupResponse> {
    const conn = await this.ensureDb();
    const settings = await this.getSettingsInternal(conn);
    const norm = code.trim().toUpperCase();
    if (norm === settings.base_currency) {
      return { code: norm, base_currency: settings.base_currency, rate_to_base: 1.0, source: 'base' };
    }
    const { source, rates } = await fetchLatestFxRates(settings.base_currency);
    const rate = rates[norm];
    if (!rate) throw new Error(`Курс для '${norm}' не найден`);
    return { code: norm, base_currency: settings.base_currency, rate_to_base: round6(rate), source };
  }

  async getTemplates(): Promise<SubscriptionTemplate[]> {
    const conn = await this.ensureDb();
    const rows = (await conn.query('SELECT * FROM templates WHERE deleted_at IS NULL ORDER BY sort_order ASC, id ASC')).values || [];
    return rows.map(mapTemplateRow);
  }

  async createTemplate(payload: TemplatePayload): Promise<SubscriptionTemplate> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    const res = await conn.run(
      `INSERT INTO templates (
        uuid, name, category, amount, currency, billing_cycle, color, icon,
        payment_method, url, notes, sort_order, created_at, updated_at, updated_by, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        newUuid(),
        payload.name,
        payload.category || 'Другое',
        round2(payload.amount),
        payload.currency.toUpperCase(),
        payload.billing_cycle,
        payload.color || '#0a84ff',
        payload.icon || 'layers',
        payload.payment_method || '',
        payload.url || '',
        payload.notes || '',
        payload.sort_order ?? 0,
        now,
        now,
        deviceId,
      ]
    );
    const row = (await conn.query('SELECT * FROM templates WHERE id = ?', [Number(res.changes?.lastId)])).values?.[0];
    return mapTemplateRow(row!);
  }

  async updateTemplate(id: number, payload: Partial<TemplatePayload>): Promise<SubscriptionTemplate> {
    const conn = await this.ensureDb();
    const row = (await conn.query('SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL', [id])).values?.[0];
    if (!row) throw new Error('Шаблон не найден');
    const existing = mapTemplateRow(row);
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      `UPDATE templates SET name = ?, category = ?, amount = ?, currency = ?, billing_cycle = ?,
        color = ?, icon = ?, payment_method = ?, url = ?, notes = ?, sort_order = ?, updated_at = ?, updated_by = ?
      WHERE id = ?`,
      [
        payload.name ?? existing.name,
        payload.category ?? existing.category,
        round2(payload.amount ?? existing.amount),
        (payload.currency ?? existing.currency).toUpperCase(),
        payload.billing_cycle ?? existing.billing_cycle,
        payload.color ?? existing.color,
        payload.icon ?? existing.icon,
        payload.payment_method ?? existing.payment_method,
        payload.url ?? existing.url,
        payload.notes ?? existing.notes,
        payload.sort_order ?? existing.sort_order,
        now,
        deviceId,
        id,
      ]
    );
    const updated = (await conn.query('SELECT * FROM templates WHERE id = ?', [id])).values?.[0];
    return mapTemplateRow(updated!);
  }

  async deleteTemplate(id: number): Promise<{ deleted: boolean; id: number }> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      'UPDATE templates SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL',
      [now, now, deviceId, id]
    );
    return { deleted: true, id };
  }

  async getDashboardLayout(): Promise<DashboardLayoutResponse> {
    const conn = await this.ensureDb();
    const row = (await conn.query('SELECT dashboard_layout_json, updated_at FROM settings WHERE id = 1')).values?.[0];
    const raw = String(row?.dashboard_layout_json || '').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as DashboardWidgetConfig[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { widgets: parsed };
        }
      } catch {
        // fallback below
      }
    }
    return { widgets: DEFAULT_LOCAL_DASHBOARD_LAYOUT };
  }

  async saveDashboardLayout(widgets: DashboardWidgetConfig[]): Promise<DashboardLayoutResponse> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      `UPDATE settings SET dashboard_layout_json = ?, updated_at = ?, layout_updated_at = ?, layout_updated_by = ? WHERE id = 1`,
      [JSON.stringify(widgets), now, now, deviceId]
    );
    return { widgets };
  }

  async resetDashboardLayout(): Promise<DashboardLayoutResponse> {
    const conn = await this.ensureDb();
    const now = utcNowIsoMs();
    const deviceId = await this.getDeviceId(conn);
    await conn.run(
      `UPDATE settings SET dashboard_layout_json = '', updated_at = ?, layout_updated_at = ?, layout_updated_by = ? WHERE id = 1`,
      [now, now, deviceId]
    );
    return { widgets: DEFAULT_LOCAL_DASHBOARD_LAYOUT };
  }

  // ---------- Sync Export / Merge / QR Exchange ----------

  private async readStoreState(conn: SQLiteDBConnection): Promise<MergeStoreState> {
    const st = (await conn.query('SELECT * FROM sync_state WHERE id = 1')).values?.[0];
    const deviceId = String(st?.device_id || 'android');
    const deviceName = String(st?.device_name || 'Android');
    const sr = (await conn.query('SELECT * FROM settings WHERE id = 1')).values?.[0];
    const base = String(sr?.base_currency || DEFAULT_BASE_CURRENCY).toUpperCase();
    const settings: SyncSettingsPayload = {
      base_currency: base,
      monthly_budget: round2(Number(sr?.monthly_budget ?? DEFAULT_MONTHLY_BUDGET)),
      budget_updated_at: String(sr?.budget_updated_at || ''),
      budget_updated_by: String(sr?.budget_updated_by || deviceId),
      rates_last_updated_at: String(sr?.rates_last_updated_at || ''),
      rates_last_source: String(sr?.rates_last_source || 'manual'),
      rates_meta_updated_at: String(sr?.rates_meta_updated_at || ''),
      rates_meta_updated_by: String(sr?.rates_meta_updated_by || deviceId),
      dashboard_layout_json: String(sr?.dashboard_layout_json || ''),
      layout_updated_at: String(sr?.layout_updated_at || ''),
      layout_updated_by: String(sr?.layout_updated_by || deviceId),
      rates_base_currency: base,
    };

    const currencies: SyncCurrencyRecord[] = ((await conn.query('SELECT * FROM currencies')).values || []).map((r) => ({
      code: String(r.code).toUpperCase(),
      name: String(r.name),
      symbol: String(r.symbol),
      rate_to_base: round6(Number(r.rate_to_base)),
      is_manual: Boolean(Number(r.is_manual)),
      sort_order: Number(r.sort_order || 0),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      updated_by: String(r.updated_by || deviceId),
      deleted_at: r.deleted_at ? String(r.deleted_at) : null,
    }));

    const templates: SyncTemplateRecord[] = ((await conn.query('SELECT * FROM templates')).values || []).map((r) => ({
      uuid: String(r.uuid),
      name: String(r.name),
      category: String(r.category || 'Другое'),
      amount: round2(Number(r.amount)),
      currency: String(r.currency).toUpperCase(),
      billing_cycle: String(r.billing_cycle) as BillingCycle,
      color: String(r.color || '#0a84ff'),
      icon: String(r.icon || 'layers'),
      payment_method: String(r.payment_method || ''),
      url: String(r.url || ''),
      notes: String(r.notes || ''),
      sort_order: Number(r.sort_order || 0),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      updated_by: String(r.updated_by || deviceId),
      deleted_at: r.deleted_at ? String(r.deleted_at) : null,
    }));

    const subscriptions: SyncSubscriptionRecord[] = ((await conn.query('SELECT * FROM subscriptions')).values || []).map((r) => ({
      uuid: String(r.uuid),
      name: String(r.name),
      category: String(r.category || 'Другое'),
      amount: round2(Number(r.amount)),
      currency: String(r.currency).toUpperCase(),
      billing_cycle: String(r.billing_cycle) as BillingCycle,
      next_billing_date: String(r.next_billing_date),
      status: String(r.status) === 'paused' ? 'paused' : 'active',
      payment_method: String(r.payment_method || ''),
      color: String(r.color || '#6366f1'),
      icon: String(r.icon || ''),
      url: String(r.url || ''),
      notes: String(r.notes || ''),
      auto_renew: Boolean(Number(r.auto_renew)),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      updated_by: String(r.updated_by || deviceId),
      deleted_at: r.deleted_at ? String(r.deleted_at) : null,
    }));

    const paymentHistory: SyncPaymentRecord[] = ((await conn.query('SELECT * FROM payment_history')).values || []).map((r) => ({
      uuid: String(r.uuid),
      subscription_uuid: r.subscription_uuid ? String(r.subscription_uuid) : null,
      subscription_name: String(r.subscription_name),
      category: String(r.category || 'Другое'),
      color: String(r.color || '#6366f1'),
      icon: String(r.icon || 'layers'),
      amount: round2(Number(r.amount)),
      currency: String(r.currency).toUpperCase(),
      converted_amount: round2(Number(r.converted_amount)),
      base_currency: String(r.base_currency).toUpperCase(),
      billing_date: String(r.billing_date),
      source: String(r.source) === 'manual' ? 'manual' : 'auto',
      created_at: String(r.created_at),
      updated_at: String(r.updated_at || r.created_at),
      updated_by: String(r.updated_by || deviceId),
      deleted_at: r.deleted_at ? String(r.deleted_at) : null,
    }));

    return { deviceId, deviceName, settings, currencies, templates, subscriptions, paymentHistory };
  }

  private async exportBundleInternal(conn: SQLiteDBConnection): Promise<SyncBundle> {
    const state = await this.readStoreState(conn);
    return {
      schema_version: SYNC_SCHEMA_VERSION,
      device_id: state.deviceId,
      device_name: state.deviceName,
      exported_at: utcNowIsoMs(),
      settings: state.settings,
      currencies: state.currencies,
      templates: state.templates,
      subscriptions: state.subscriptions,
      payment_history: state.paymentHistory,
    };
  }

  private async applyMergedState(
    conn: SQLiteDBConnection,
    next: MergeStoreState,
    peerId: string,
    peerName: string
  ): Promise<void> {
    const now = utcNowIsoMs();
    for (const c of next.currencies) {
      await conn.run(
        `INSERT OR REPLACE INTO currencies (
          code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.code, c.name, c.symbol, c.rate_to_base, c.is_manual ? 1 : 0, c.sort_order, c.created_at, c.updated_at, c.updated_by, c.deleted_at]
      );
    }

    for (const t of next.templates) {
      await conn.run(
        `INSERT INTO templates (
          uuid, name, category, amount, currency, billing_cycle, color, icon,
          payment_method, url, notes, sort_order, created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uuid) DO UPDATE SET
          name=excluded.name, category=excluded.category, amount=excluded.amount, currency=excluded.currency,
          billing_cycle=excluded.billing_cycle, color=excluded.color, icon=excluded.icon,
          payment_method=excluded.payment_method, url=excluded.url, notes=excluded.notes,
          sort_order=excluded.sort_order, updated_at=excluded.updated_at, updated_by=excluded.updated_by,
          deleted_at=excluded.deleted_at`,
        [t.uuid, t.name, t.category, t.amount, t.currency, t.billing_cycle, t.color, t.icon, t.payment_method, t.url, t.notes, t.sort_order, t.created_at, t.updated_at, t.updated_by, t.deleted_at]
      );
    }

    for (const s of next.subscriptions) {
      await conn.run(
        `INSERT INTO subscriptions (
          uuid, name, category, amount, currency, billing_cycle, next_billing_date, status,
          payment_method, color, icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uuid) DO UPDATE SET
          name=excluded.name, category=excluded.category, amount=excluded.amount, currency=excluded.currency,
          billing_cycle=excluded.billing_cycle, next_billing_date=excluded.next_billing_date, status=excluded.status,
          payment_method=excluded.payment_method, color=excluded.color, icon=excluded.icon, url=excluded.url,
          notes=excluded.notes, auto_renew=excluded.auto_renew, updated_at=excluded.updated_at,
          updated_by=excluded.updated_by, deleted_at=excluded.deleted_at`,
        [s.uuid, s.name, s.category, s.amount, s.currency, s.billing_cycle, s.next_billing_date, s.status, s.payment_method, s.color, s.icon, s.url, s.notes, s.auto_renew ? 1 : 0, s.created_at, s.updated_at, s.updated_by, s.deleted_at]
      );
    }

    const subUuidToId = new Map<string, number>();
    for (const r of (await conn.query('SELECT id, uuid FROM subscriptions WHERE deleted_at IS NULL')).values || []) {
      subUuidToId.set(String(r.uuid), Number(r.id));
    }

    for (const p of next.paymentHistory) {
      const subId = p.subscription_uuid ? subUuidToId.get(p.subscription_uuid) ?? null : null;
      await conn.run(
        `INSERT INTO payment_history (
          uuid, subscription_id, subscription_uuid, subscription_name, category, color, icon,
          amount, currency, converted_amount, base_currency, billing_date, source,
          created_at, updated_at, updated_by, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uuid) DO UPDATE SET
          subscription_id=excluded.subscription_id, subscription_uuid=excluded.subscription_uuid,
          subscription_name=excluded.subscription_name, category=excluded.category, color=excluded.color,
          icon=excluded.icon, amount=excluded.amount, currency=excluded.currency,
          converted_amount=excluded.converted_amount, base_currency=excluded.base_currency,
          source=excluded.source, updated_at=excluded.updated_at, updated_by=excluded.updated_by,
          deleted_at=excluded.deleted_at`,
        [p.uuid, subId, p.subscription_uuid, p.subscription_name, p.category, p.color, p.icon, p.amount, p.currency, p.converted_amount, p.base_currency, p.billing_date, p.source, p.created_at, p.updated_at, p.updated_by, p.deleted_at]
      );
    }

    const ratesSnapshot = await this.getRatesMap(conn, next.settings.base_currency);
    await conn.run(
      `UPDATE settings SET
        base_currency = ?, monthly_budget = ?, exchange_rates = ?, updated_at = ?,
        rates_last_updated_at = ?, rates_last_source = ?, dashboard_layout_json = ?,
        budget_updated_at = ?, budget_updated_by = ?, rates_meta_updated_at = ?,
        rates_meta_updated_by = ?, layout_updated_at = ?, layout_updated_by = ?
      WHERE id = 1`,
      [
        next.settings.base_currency,
        next.settings.monthly_budget,
        JSON.stringify(ratesSnapshot),
        now,
        next.settings.rates_last_updated_at,
        next.settings.rates_last_source,
        next.settings.dashboard_layout_json,
        next.settings.budget_updated_at,
        next.settings.budget_updated_by,
        next.settings.rates_meta_updated_at,
        next.settings.rates_meta_updated_by,
        next.settings.layout_updated_at,
        next.settings.layout_updated_by,
      ]
    );
    await conn.run(
      'UPDATE sync_state SET last_sync_at = ?, last_peer_id = ?, last_peer_name = ? WHERE id = 1',
      [now, peerId, peerName]
    );
  }

  async getSyncStatus(): Promise<SyncStatusResponse> {
    const conn = await this.ensureDb();
    const st = (await conn.query('SELECT * FROM sync_state WHERE id = 1')).values?.[0];
    const pairing = getSavedMacPairing();
    return {
      device_id: String(st?.device_id || 'android'),
      device_name: String(st?.device_name || 'Android'),
      last_sync_at: pairing?.last_sync_at || String(st?.last_sync_at || ''),
      last_peer_id: pairing?.mac_device_id || String(st?.last_peer_id || ''),
      last_peer_name: pairing?.mac_name || String(st?.last_peer_name || ''),
      schema_version: Number(st?.schema_version || SYNC_SCHEMA_VERSION),
      auto_sync_enabled: Boolean(pairing),
      auto_sync_port: pairing?.port || 0,
      paired_devices: [],
      session: {
        active: false,
        listener_running: false,
        persistent: false,
        host: pairing?.mac_host || '',
        mdns: pairing?.mac_mdns || '',
        port: pairing?.port || 0,
        expires_at: '',
        last_exchange_at: pairing?.last_sync_at || String(st?.last_sync_at || ''),
        last_exchange_stats: null,
      },
    };
  }

  async updateSyncSettings(_autoSyncEnabled: boolean): Promise<SyncStatusResponse> {
    return this.getSyncStatus();
  }

  async unpairDevice(_deviceId: string): Promise<{ deleted: boolean; device_id: string }> {
    clearMacPairing();
    return { deleted: true, device_id: _deviceId };
  }

  async startSyncSession(_ttlSeconds = 300): Promise<never> {
    throw new Error('QR-код привязки генерируется на macOS-приложении SubPulse.');
  }

  async stopSyncSession(): Promise<{ active: boolean }> {
    return { active: false };
  }

  private async tryEndpoints(
    hosts: string[],
    port: number,
    path: string,
    init: RequestInit
  ): Promise<{ resp: Response; host: string }> {
    const uniqueHosts = Array.from(new Set(hosts.map((h) => h.trim()).filter(Boolean)));
    let lastErr: unknown = null;
    for (const host of uniqueHosts) {
      try {
        const resp = await fetchWithTimeout(`http://${host}:${port}${path}`, init, 3800);
        return { resp, host };
      } catch (err) {
        lastErr = err;
      }
    }
    throw new SyncOfflineError(
      lastErr instanceof Error ? 'Mac недоступен в текущей сети Wi-Fi' : undefined
    );
  }

  async pairWithCodeAndHost(
    host: string,
    port: number,
    pairCode: string,
    mdns?: string
  ): Promise<SyncMergeStats> {
    const cleanCode = normalizePairCode(pairCode);
    if (cleanCode.length !== 6) {
      throw new Error('Введите 6-значный код привязки (например, 482-915).');
    }
    const hosts = [host.trim(), (mdns || '').trim()].filter(Boolean);
    if (hosts.length === 0 || !Number.isFinite(port) || port <= 0) {
      throw new Error('Укажите корректный адрес Mac (например, 192.168.1.42:47821).');
    }

    const conn = await this.ensureDb();
    const localBundle = await this.exportBundleInternal(conn);
    const { privateKey, publicKeyB64u } = await generateEcdhP256KeyPair();

    // Step 1: ECDH P-256 handshake authenticated by 6-digit code (brute-force limited on Mac)
    const { resp: initResp, host: reachedHost } = await this.tryEndpoints(
      hosts,
      port,
      '/api/sync/pair/init',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pair_code: cleanCode,
          client_pub: publicKeyB64u,
        }),
      }
    );
    if (!initResp.ok) {
      let detail = `HTTP ${initResp.status}`;
      try {
        const errJson = (await initResp.json()) as { detail?: string };
        if (errJson.detail) detail = errJson.detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    const initData = (await initResp.json()) as {
      mac_pub: string;
      handshake_token: string;
      mac_device_id: string;
      mac_name: string;
      mac_mdns: string;
    };

    const sessionKey = await deriveEcdhPairingKey(privateKey, initData.mac_pub, cleanCode);

    // Step 2: Encrypted credential exchange + initial data merge
    const pairRequest = {
      device_id: localBundle.device_id,
      device_name: localBundle.device_name || 'Android',
      bundle: localBundle,
    };
    const envelope = await encryptBundleEnvelope(pairRequest as unknown as SyncBundle, sessionKey);
    const compResp = await fetchWithTimeout(
      `http://${reachedHost}:${port}/api/sync/pair/complete`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initData.handshake_token}`,
        },
        body: JSON.stringify(envelope),
      },
      6000
    );
    if (!compResp.ok) {
      let detail = `HTTP ${compResp.status}`;
      try {
        const errJson = (await compResp.json()) as { detail?: string };
        if (errJson.detail) detail = errJson.detail;
      } catch {
        // ignore
      }
      throw new Error(`Не удалось завершить привязку: ${detail}`);
    }
    const body = (await compResp.json()) as {
      ok: boolean;
      synced_at?: string;
      envelope: EncryptedEnvelope;
    };
    const pairRes = (await decryptBundleEnvelope(body.envelope, sessionKey)) as unknown as {
      paired: boolean;
      device_token: string;
      device_key: string;
      mac_device_id: string;
      mac_name: string;
      mac_host: string;
      mac_mdns: string;
      port: number;
      bundle: SyncBundle;
    };
    const syncedAt = body.synced_at || utcNowIsoMs();
    saveMacPairing({
      mac_device_id: pairRes.mac_device_id || initData.mac_device_id,
      mac_name: pairRes.mac_name || initData.mac_name || 'Mac',
      mac_host: reachedHost || pairRes.mac_host || host,
      mac_mdns: pairRes.mac_mdns || initData.mac_mdns || '',
      port: pairRes.port || port,
      device_token: pairRes.device_token,
      device_key: pairRes.device_key,
      paired_at: syncedAt,
      last_sync_at: syncedAt,
    });
    const localState = await this.readStoreState(conn);
    const merged = mergeSyncBundle(localState, pairRes.bundle);
    await this.applyMergedState(conn, merged.next, merged.peerId, merged.peerName);
    return merged.stats;
  }

  async exchangeWithMacQr(qrPayload: SyncQrPayload): Promise<SyncMergeStats> {
    const conn = await this.ensureDb();
    const localBundle = await this.exportBundleInternal(conn);
    const keyBytes = b64uDecode(qrPayload.key);
    const hosts = [qrPayload.host, qrPayload.mdns || ''].filter(Boolean);

    // Persistent pairing mode (v2 one-time QR -> saves permanent token + AES key)
    if (qrPayload.mode === 'pair' || (qrPayload.v || 1) >= 2) {
      const pairRequest = {
        device_id: localBundle.device_id,
        device_name: localBundle.device_name || 'Android',
        bundle: localBundle,
      };
      const envelope = await encryptBundleEnvelope(
        pairRequest as unknown as SyncBundle,
        keyBytes
      );
      const { resp, host: reachedHost } = await this.tryEndpoints(
        hosts,
        qrPayload.port,
        '/api/sync/pair/complete',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${qrPayload.token}`,
          },
          body: JSON.stringify(envelope),
        }
      );
      if (!resp.ok) {
        let detail = `HTTP ${resp.status}`;
        try {
          const errJson = (await resp.json()) as { detail?: string };
          if (errJson.detail) detail = errJson.detail;
        } catch {
          // ignore
        }
        throw new Error(`Ошибка привязки к Mac: ${detail}`);
      }
      const body = (await resp.json()) as { ok: boolean; synced_at?: string; envelope: EncryptedEnvelope };
      const pairRes = (await decryptBundleEnvelope(body.envelope, keyBytes)) as unknown as {
        paired: boolean;
        device_token: string;
        device_key: string;
        mac_device_id: string;
        mac_name: string;
        mac_host: string;
        mac_mdns: string;
        port: number;
        stats?: SyncMergeStats;
        bundle: SyncBundle;
      };
      const syncedAt = body.synced_at || utcNowIsoMs();
      saveMacPairing({
        mac_device_id: pairRes.mac_device_id || qrPayload.mac_device_id,
        mac_name: pairRes.mac_name || qrPayload.mac_name || 'Mac',
        mac_host: reachedHost || pairRes.mac_host || qrPayload.host,
        mac_mdns: pairRes.mac_mdns || qrPayload.mdns || '',
        port: pairRes.port || qrPayload.port,
        device_token: pairRes.device_token,
        device_key: pairRes.device_key,
        paired_at: syncedAt,
        last_sync_at: syncedAt,
      });
      const localState = await this.readStoreState(conn);
      const merged = mergeSyncBundle(localState, pairRes.bundle);
      await this.applyMergedState(conn, merged.next, merged.peerId, merged.peerName);
      return merged.stats;
    }

    // Legacy single-session QR fallback
    const envelope = await encryptBundleEnvelope(localBundle, keyBytes);
    const { resp } = await this.tryEndpoints(hosts, qrPayload.port, '/api/sync/exchange', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${qrPayload.token}`,
      },
      body: JSON.stringify(envelope),
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const errJson = (await resp.json()) as { detail?: string };
        if (errJson.detail) detail = errJson.detail;
      } catch {
        // ignore
      }
      throw new Error(`Ошибка синхронизации с Mac: ${detail}`);
    }
    const body = (await resp.json()) as { ok: boolean; envelope: EncryptedEnvelope };
    const macBundle = await decryptBundleEnvelope(body.envelope, keyBytes);
    const localState = await this.readStoreState(conn);
    const merged = mergeSyncBundle(localState, macBundle);
    await this.applyMergedState(conn, merged.next, merged.peerId, merged.peerName);
    return merged.stats;
  }

  async autoSyncWithPairedMac(): Promise<{ stats: SyncMergeStats; syncedAt: string }> {
    const pairing = getSavedMacPairing();
    if (!pairing) {
      throw new SyncRevokedError('Устройство ещё не привязано к Mac');
    }
    const conn = await this.ensureDb();
    const localBundle = await this.exportBundleInternal(conn);
    const keyBytes = b64uDecode(pairing.device_key);
    const envelope = await encryptBundleEnvelope(localBundle, keyBytes);
    const hosts = [pairing.mac_host, pairing.mac_mdns].filter(Boolean);

    const { resp, host: reachedHost } = await this.tryEndpoints(
      hosts,
      pairing.port,
      '/api/sync/exchange',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairing.device_token}`,
          'X-Device-Id': localBundle.device_id,
        },
        body: JSON.stringify(envelope),
      }
    );
    if (resp.status === 401) {
      clearMacPairing();
      throw new SyncRevokedError('Доступ отозван на Mac. Привяжите телефон заново по QR.');
    }
    if (!resp.ok) {
      throw new Error(`Ошибка автосинхронизации (HTTP ${resp.status})`);
    }
    const body = (await resp.json()) as { ok: boolean; synced_at?: string; envelope: EncryptedEnvelope };
    const macBundle = await decryptBundleEnvelope(body.envelope, keyBytes);
    const localState = await this.readStoreState(conn);
    const merged = mergeSyncBundle(localState, macBundle);
    await this.applyMergedState(conn, merged.next, merged.peerId, merged.peerName);

    const syncedAt = body.synced_at || utcNowIsoMs();
    saveMacPairing({
      ...pairing,
      mac_host: reachedHost || pairing.mac_host,
      last_sync_at: syncedAt,
    });
    return { stats: merged.stats, syncedAt };
  }

  async exportSyncFile(passphrase = ''): Promise<boolean> {
    const conn = await this.ensureDb();
    const bundle = await this.exportBundleInternal(conn);
    const cleanPass = passphrase.trim();
    let snapshot: SyncSnapshotFile;
    if (!cleanPass) {
      snapshot = {
        format: SYNC_SNAPSHOT_FORMAT,
        v: SYNC_SCHEMA_VERSION,
        encrypted: false,
        exported_at: bundle.exported_at,
        bundle,
      };
    } else {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKeyFromPassphrase(cleanPass, salt);
      const env = await encryptBundleEnvelope(bundle, key);
      snapshot = {
        format: SYNC_SNAPSHOT_FORMAT,
        v: SYNC_SCHEMA_VERSION,
        encrypted: true,
        exported_at: bundle.exported_at,
        salt: b64uEncode(salt),
        nonce: env.nonce,
        ciphertext: env.ciphertext,
      };
    }
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'subpulse-android.subpulse-sync';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  async importSyncFile(
    snapshot: Record<string, unknown>,
    passphrase = ''
  ): Promise<SyncImportFileResponse> {
    const conn = await this.ensureDb();
    const snap = snapshot as unknown as SyncSnapshotFile;
    if (snap.format !== SYNC_SNAPSHOT_FORMAT) {
      throw new Error('Неверный формат файла .subpulse-sync');
    }
    let incoming: SyncBundle;
    if (snap.encrypted) {
      if (!passphrase.trim()) throw new Error('Файл зашифрован — укажите пароль');
      const salt = b64uDecode(snap.salt || '');
      const key = await deriveKeyFromPassphrase(passphrase.trim(), salt);
      incoming = await decryptBundleEnvelope({ nonce: snap.nonce || '', ciphertext: snap.ciphertext || '' }, key);
    } else if (snap.bundle) {
      incoming = snap.bundle;
    } else {
      throw new Error('В снимке отсутствуют данные bundle');
    }
    const localState = await this.readStoreState(conn);
    const merged = mergeSyncBundle(localState, incoming);
    await this.applyMergedState(conn, merged.next, merged.peerId, merged.peerName);
    const status = await this.getSyncStatus();
    return {
      ok: true,
      stats: merged.stats,
      state: {
        device_id: status.device_id,
        device_name: status.device_name,
        last_sync_at: status.last_sync_at,
        last_peer_id: status.last_peer_id,
        last_peer_name: status.last_peer_name,
        schema_version: status.schema_version,
        auto_sync_enabled: status.auto_sync_enabled,
        auto_sync_port: status.auto_sync_port,
      },
    };
  }
}

export const localSqliteProvider = new LocalSqliteDataProvider();
