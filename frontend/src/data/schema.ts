/**
 * SQLite schema for Android (@capacitor-community/sqlite).
 * Kept in sync with backend/app/database.py (including UUIDs, tombstones, and sync_state).
 */
export const ANDROID_SQLITE_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT 'Android',
  last_sync_at TEXT NOT NULL DEFAULT '',
  last_peer_id TEXT NOT NULL DEFAULT '',
  last_peer_name TEXT NOT NULL DEFAULT '',
  schema_version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Другое',
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  next_billing_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  payment_method TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6366f1',
  icon TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  auto_renew INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_next_billing_date ON subscriptions(next_billing_date);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  base_currency TEXT NOT NULL DEFAULT 'RUB',
  monthly_budget REAL NOT NULL DEFAULT 15000.0,
  exchange_rates TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  rates_last_updated_at TEXT NOT NULL DEFAULT '',
  rates_last_source TEXT NOT NULL DEFAULT 'manual',
  dashboard_layout_json TEXT NOT NULL DEFAULT '',
  budget_updated_at TEXT NOT NULL DEFAULT '',
  budget_updated_by TEXT NOT NULL DEFAULT '',
  rates_meta_updated_at TEXT NOT NULL DEFAULT '',
  rates_meta_updated_by TEXT NOT NULL DEFAULT '',
  layout_updated_at TEXT NOT NULL DEFAULT '',
  layout_updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS currencies (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  rate_to_base REAL NOT NULL CHECK (rate_to_base > 0),
  is_manual INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Другое',
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  color TEXT NOT NULL DEFAULT '#0a84ff',
  icon TEXT NOT NULL DEFAULT 'layers',
  payment_method TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS payment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  subscription_id INTEGER,
  subscription_uuid TEXT,
  subscription_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Другое',
  color TEXT NOT NULL DEFAULT '#6366f1',
  icon TEXT NOT NULL DEFAULT 'layers',
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  converted_amount REAL NOT NULL CHECK (converted_amount >= 0),
  base_currency TEXT NOT NULL,
  billing_date TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  deleted_at TEXT,
  UNIQUE (subscription_id, billing_date),
  FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_payment_history_billing_date ON payment_history(billing_date DESC);
CREATE INDEX IF NOT EXISTS idx_payment_history_sub_uuid_date ON payment_history(subscription_uuid, billing_date);
`;
