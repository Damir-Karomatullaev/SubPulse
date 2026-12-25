export type Currency = string;

export type BillingCycle = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export type SubscriptionStatus = 'active' | 'paused';

export type SortField =
  | 'next_billing_date'
  | 'amount_in_base'
  | 'monthly_equivalent'
  | 'name'
  | 'category'
  | 'created_at';

export type SortDirection = 'asc' | 'desc';

export type NavTab = 'overview' | 'subscriptions' | 'calendar' | 'history' | 'csv' | 'settings';

export type SubscriptionCategory =
  | 'Стриминг'
  | 'Музыка'
  | 'AI и разработка'
  | 'Облако'
  | 'Продуктивность'
  | 'Фитнес'
  | 'Новости'
  | 'Игры'
  | 'Финансы'
  | 'Другое';

export interface Subscription {
  id: number;
  name: string;
  category: SubscriptionCategory | string;
  amount: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  next_billing_date: string;
  status: SubscriptionStatus;
  payment_method: string;
  color: string;
  icon: string;
  url: string;
  notes: string;
  auto_renew: boolean;
  monthly_equivalent: number;
  yearly_equivalent: number;
  amount_in_base: number;
  days_until_billing: number;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionPayload {
  name: string;
  category: string;
  amount: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  next_billing_date: string;
  status: SubscriptionStatus;
  payment_method: string;
  color: string;
  icon: string;
  url: string;
  notes: string;
  auto_renew: boolean;
}

export interface SubscriptionsListResponse {
  items: Subscription[];
  total: number;
  base_currency: Currency;
}

export interface SubscriptionFilters {
  search: string;
  status: 'all' | SubscriptionStatus;
  category: string;
  currency: '' | Currency;
  sort_by: SortField;
  sort_dir: SortDirection;
}

export type ExchangeRates = Record<string, number>;

export interface CurrencyItem {
  code: string;
  name: string;
  symbol: string;
  rate_to_base: number;
  is_manual: boolean;
  sort_order: number;
  subscriptions_count: number;
  templates_count: number;
  is_base: boolean;
  created_at: string;
  updated_at: string;
}

export interface CurrencyListResponse {
  items: CurrencyItem[];
  base_currency: string;
  rates_last_updated_at: string;
  rates_last_source: string;
}

export interface CurrencyCreatePayload {
  code: string;
  name: string;
  symbol: string;
  rate_to_base: number;
  is_manual?: boolean;
  sort_order?: number;
}

export interface CurrencyUpdatePayload {
  name?: string;
  symbol?: string;
  rate_to_base?: number;
  is_manual?: boolean;
  sort_order?: number;
}

export interface RatesRefreshResponse {
  updated: string[];
  skipped_manual: string[];
  missing: string[];
  source: string;
  updated_at: string;
  base_currency: string;
  currencies: CurrencyItem[];
}

export interface CurrencyRateLookupResponse {
  code: string;
  base_currency: string;
  rate_to_base: number;
  source: string;
}

export interface SubscriptionTemplate {
  id: number;
  name: string;
  category: string;
  amount: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  color: string;
  icon: string;
  payment_method: string;
  url: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface TemplatePayload {
  name: string;
  category: string;
  amount: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  color: string;
  icon: string;
  payment_method?: string;
  url?: string;
  notes?: string;
  sort_order?: number;
}

export interface TemplateListResponse {
  items: SubscriptionTemplate[];
  total?: number;
}

export type WidgetType =
  | 'kpi_monthly'
  | 'kpi_yearly'
  | 'kpi_upcoming'
  | 'kpi_top_category'
  | 'category_chart'
  | 'forecast_chart'
  | 'upcoming_list';

export type WidgetWidth = 'compact' | 'medium' | 'half' | 'large' | 'wide';

export interface DashboardWidgetSettings {
  days?: number;
  forecast_mode?: 'actual_total' | 'normalized_total' | 'cumulative_total';
  chart_kind?: 'bar' | 'area';
}

export interface DashboardWidgetConfig {
  id: string;
  type: WidgetType;
  title?: string;
  width: WidgetWidth;
  visible: boolean;
  settings?: DashboardWidgetSettings;
}

export interface DashboardLayoutResponse {
  widgets: DashboardWidgetConfig[];
}

export interface AppSettings {
  base_currency: Currency;
  monthly_budget: number;
  exchange_rates: ExchangeRates;
  rates_last_updated_at: string;
  rates_last_source: string;
}

export interface CategoryBreakdownItem {
  category: string;
  monthly_amount: number;
  yearly_amount?: number;
  share_pct: number;
  count: number;
  color: string;
}

export interface TopCategoryInfo {
  category: string;
  monthly_amount: number;
  share_pct: number;
  count: number;
  color: string;
}

export interface ForecastMonthItem {
  month: string;
  label: string;
  actual_total: number;
  normalized_total: number;
  cumulative_total: number;
  charges_count: number;
}

export interface DashboardSummary {
  base_currency: Currency;
  monthly_total: number;
  yearly_total: number;
  monthly_budget: number;
  budget_usage_pct: number;
  active_count: number;
  paused_count: number;
  upcoming_7d_total: number;
  upcoming_7d_count: number;
  upcoming_7d_items: Subscription[];
  upcoming_30d_items: Subscription[];
  upcoming_90d_items: Subscription[];
  overdue_count: number;
  overdue_total: number;
  top_category: TopCategoryInfo | null;
  by_category: CategoryBreakdownItem[];
  forecast_12m: ForecastMonthItem[];
}

export interface HealthResponse {
  status: string;
  db: string;
  subscriptions_count: number;
}

export interface CsvImportResult {
  imported: number;
  skipped: number;
  errors: string[];
  items: Subscription[];
}

export interface DemoResetResponse {
  reset: boolean;
  subscriptions_count: number;
}

export interface PaymentHistoryItem {
  id: number;
  subscription_id: number | null;
  subscription_name: string;
  category: string;
  color: string;
  icon: string;
  amount: number;
  currency: Currency;
  converted_amount: number;
  base_currency: Currency;
  billing_date: string;
  source: 'auto' | 'manual';
  created_at: string;
}

export interface PaymentMonthSummary {
  month: string;
  label: string;
  count: number;
  total_converted: number;
}

export interface PaymentHistoryListResponse {
  base_currency: Currency;
  items: PaymentHistoryItem[];
  total_count: number;
  total_converted: number;
  months: PaymentMonthSummary[];
}

export interface MarkPaidResponse {
  subscription: Subscription;
  payment: PaymentHistoryItem;
  created: boolean;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

export interface SyncMergeStats {
  settings_updated: number;
  currencies_applied: number;
  currencies_skipped: number;
  templates_applied: number;
  templates_skipped: number;
  subscriptions_applied: number;
  subscriptions_skipped: number;
  payments_applied: number;
  payments_skipped: number;
  payments_deduplicated: number;
  conflicts_resolved: number;
}

export interface PairedDeviceItem {
  device_id: string;
  device_name: string;
  paired_at: string;
  last_sync_at: string;
  last_ip: string;
}

export interface SyncSessionPublicStatus {
  active: boolean;
  listener_running?: boolean;
  persistent?: boolean;
  host: string;
  mdns?: string;
  port: number;
  expires_at: string;
  attempts_left?: number;
  last_exchange_at: string;
  last_exchange_stats: SyncMergeStats | null;
  last_paired_device_name?: string;
}

export interface SyncStatusResponse {
  device_id: string;
  device_name: string;
  last_sync_at: string;
  last_peer_id: string;
  last_peer_name: string;
  schema_version: number;
  auto_sync_enabled: boolean;
  auto_sync_port: number;
  paired_devices: PairedDeviceItem[];
  session: SyncSessionPublicStatus;
}

export interface SyncQrPayload {
  v: number;
  mode?: 'pair' | 'session';
  host: string;
  mdns?: string;
  port: number;
  token: string;
  key: string;
  mac_device_id: string;
  mac_name?: string;
  expires_at: string;
}

export interface SyncPairCodeTarget {
  host: string;
  port: number;
  pairCode: string;
  mdns?: string;
}

export interface SyncSessionStartResponse {
  active: boolean;
  mode?: 'pair' | 'session';
  host: string;
  mdns?: string;
  port: number;
  pair_code?: string;
  pair_code_display?: string;
  pair_uri?: string;
  attempts_left?: number;
  expires_at: string;
  ttl_seconds: number;
  qr_payload: SyncQrPayload;
}

export interface AndroidPairingInfo {
  mac_device_id: string;
  mac_name: string;
  mac_host: string;
  mac_mdns: string;
  port: number;
  device_token: string;
  device_key: string;
  paired_at: string;
  last_sync_at: string;
}

export type AutoSyncState =
  | 'unpaired'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'revoked'
  | 'error';

export interface SyncImportFileResponse {
  ok: boolean;
  stats: SyncMergeStats;
  state: Omit<SyncStatusResponse, 'session' | 'paired_devices'>;
}
