export const SYNC_SCHEMA_VERSION = 1;
export const SYNC_SNAPSHOT_FORMAT = 'subpulse-sync';

export interface SyncSettingsPayload {
  base_currency: string;
  monthly_budget: number;
  budget_updated_at: string;
  budget_updated_by: string;
  rates_last_updated_at: string;
  rates_last_source: string;
  rates_meta_updated_at: string;
  rates_meta_updated_by: string;
  dashboard_layout_json: string;
  layout_updated_at: string;
  layout_updated_by: string;
  rates_base_currency: string;
}

export interface SyncCurrencyRecord {
  code: string;
  name: string;
  symbol: string;
  rate_to_base: number;
  is_manual: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface SyncTemplateRecord {
  uuid: string;
  name: string;
  category: string;
  amount: number;
  currency: string;
  billing_cycle: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  color: string;
  icon: string;
  payment_method: string;
  url: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface SyncSubscriptionRecord {
  uuid: string;
  name: string;
  category: string;
  amount: number;
  currency: string;
  billing_cycle: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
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
  updated_by: string;
  deleted_at: string | null;
}

export interface SyncPaymentRecord {
  uuid: string;
  subscription_uuid: string | null;
  subscription_name: string;
  category: string;
  color: string;
  icon: string;
  amount: number;
  currency: string;
  converted_amount: number;
  base_currency: string;
  billing_date: string;
  source: 'auto' | 'manual';
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface SyncBundle {
  schema_version: number;
  device_id: string;
  device_name: string;
  exported_at: string;
  settings: SyncSettingsPayload | null;
  currencies: SyncCurrencyRecord[];
  templates: SyncTemplateRecord[];
  subscriptions: SyncSubscriptionRecord[];
  payment_history: SyncPaymentRecord[];
}

export interface EncryptedEnvelope {
  v: number;
  alg: 'AES-256-GCM';
  nonce: string;
  ciphertext: string;
}

export interface SyncSnapshotFile {
  format: 'subpulse-sync';
  v: number;
  encrypted: boolean;
  exported_at: string;
  bundle?: SyncBundle;
  salt?: string;
  nonce?: string;
  ciphertext?: string;
}
