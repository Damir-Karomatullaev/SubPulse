from __future__ import annotations

import copy
import json
import math
import os
import re
import sqlite3
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional

from app.models import (
    DEFAULT_BASE_CURRENCY,
    DEFAULT_CURRENCY_META,
    DEFAULT_EXCHANGE_RATES,
    DEFAULT_MONTHLY_BUDGET,
    normalize_exchange_rates,
)

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "subpulse.db"

_CURRENCY_CHECK_RE = re.compile(r"check\s*\(\s*currency\s+in\b", re.IGNORECASE)


def get_app_support_db_path() -> Path:
    return (
        Path.home()
        / "Library"
        / "Application Support"
        / "SubPulse"
        / "subpulse.db"
    )


def get_db_path() -> Path:
    env_path = os.environ.get("SUBPULSE_DB_PATH", "").strip()
    if env_path:
        return Path(env_path)
    if getattr(sys, "frozen", False) or os.environ.get("SUBPULSE_APP_SUPPORT") == "1":
        return get_app_support_db_path()
    return DEFAULT_DB_PATH


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def get_connection(db_path: Optional[Path] = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else get_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session(
    db_path: Optional[Path] = None,
) -> Generator[sqlite3.Connection, None, None]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _create_subscription_indexes(conn: sqlite3.Connection) -> None:
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_subscriptions_status "
        "ON subscriptions(status)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_subscriptions_category "
        "ON subscriptions(category)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_subscriptions_next_billing_date "
        "ON subscriptions(next_billing_date)"
    )


def _migrate_subscriptions_drop_currency_check(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subscriptions'"
    ).fetchone()
    if row is None or not row["sql"]:
        return
    table_sql = str(row["sql"])
    if not _CURRENCY_CHECK_RE.search(table_sql):
        return

    conn.execute("SAVEPOINT migrate_subscriptions_currency")
    try:
        conn.execute("DROP TABLE IF EXISTS subscriptions_new")
        conn.execute(
            """
            CREATE TABLE subscriptions_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Другое',
                amount REAL NOT NULL CHECK (amount > 0),
                currency TEXT NOT NULL,
                billing_cycle TEXT NOT NULL CHECK (
                    billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')
                ),
                next_billing_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active' CHECK (
                    status IN ('active', 'paused')
                ),
                payment_method TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '#6366f1',
                icon TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                auto_renew INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO subscriptions_new (
                id, name, category, amount, currency, billing_cycle,
                next_billing_date, status, payment_method, color,
                icon, url, notes, auto_renew, created_at, updated_at
            )
            SELECT
                id, name, category, amount, currency, billing_cycle,
                next_billing_date, status, payment_method, color,
                icon, url, notes, auto_renew, created_at, updated_at
            FROM subscriptions
            """
        )
        conn.execute("DROP TABLE subscriptions")
        conn.execute("ALTER TABLE subscriptions_new RENAME TO subscriptions")
        _create_subscription_indexes(conn)
        conn.execute("RELEASE SAVEPOINT migrate_subscriptions_currency")
    except Exception:
        conn.execute("ROLLBACK TO SAVEPOINT migrate_subscriptions_currency")
        conn.execute("RELEASE SAVEPOINT migrate_subscriptions_currency")
        raise


def _migrate_settings_columns(conn: sqlite3.Connection) -> None:
    cols = {
        str(r["name"])
        for r in conn.execute("PRAGMA table_info(settings)").fetchall()
    }
    if "rates_last_updated_at" not in cols:
        conn.execute(
            "ALTER TABLE settings ADD COLUMN rates_last_updated_at TEXT NOT NULL DEFAULT ''"
        )
    if "rates_last_source" not in cols:
        conn.execute(
            "ALTER TABLE settings ADD COLUMN rates_last_source TEXT NOT NULL DEFAULT 'manual'"
        )
    if "dashboard_layout_json" not in cols:
        conn.execute(
            "ALTER TABLE settings ADD COLUMN dashboard_layout_json TEXT NOT NULL DEFAULT ''"
        )


def _seed_currencies_if_empty(conn: sqlite3.Connection) -> None:
    row = conn.execute("SELECT COUNT(*) AS cnt FROM currencies").fetchone()
    if row is not None and int(row["cnt"]) > 0:
        return

    settings_row = conn.execute(
        "SELECT base_currency, exchange_rates FROM settings WHERE id = 1"
    ).fetchone()
    base_currency = (
        str(settings_row["base_currency"]).strip().upper()
        if settings_row is not None and settings_row["base_currency"]
        else DEFAULT_BASE_CURRENCY
    )
    raw_rates = normalize_exchange_rates(
        settings_row["exchange_rates"] if settings_row is not None else None,
        base_currency="RUB",
    )
    # In v1, settings.exchange_rates was always relative to RUB.
    # Rebase cleanly if an existing user had chosen USD or EUR as base_currency.
    base_in_v1 = float(raw_rates.get(base_currency, 1.0))
    if not math.isfinite(base_in_v1) or base_in_v1 <= 0:
        base_in_v1 = 1.0

    now = utc_now_iso()
    rows_to_insert = []
    for code, name, symbol, sort_order in DEFAULT_CURRENCY_META:
        if code == base_currency:
            rate_to_base = 1.0
        else:
            raw_val = float(raw_rates.get(code, DEFAULT_EXCHANGE_RATES.get(code, 1.0)))
            rate_to_base = round(raw_val / base_in_v1, 6)
            if not math.isfinite(rate_to_base) or rate_to_base <= 0:
                rate_to_base = 1.0
        rows_to_insert.append(
            (code, name, symbol, rate_to_base, 0, sort_order, now, now)
        )

    conn.executemany(
        """
        INSERT OR IGNORE INTO currencies (
            code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows_to_insert,
    )


def init_db(db_path: Optional[Path] = None) -> None:
    with db_session(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Другое',
                amount REAL NOT NULL CHECK (amount > 0),
                currency TEXT NOT NULL,
                billing_cycle TEXT NOT NULL CHECK (
                    billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')
                ),
                next_billing_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active' CHECK (
                    status IN ('active', 'paused')
                ),
                payment_method TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '#6366f1',
                icon TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                auto_renew INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        _migrate_subscriptions_drop_currency_check(conn)
        _create_subscription_indexes(conn)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                base_currency TEXT NOT NULL DEFAULT 'RUB',
                monthly_budget REAL NOT NULL DEFAULT 15000.0,
                exchange_rates TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rates_last_updated_at TEXT NOT NULL DEFAULT '',
                rates_last_source TEXT NOT NULL DEFAULT 'manual',
                dashboard_layout_json TEXT NOT NULL DEFAULT ''
            )
            """
        )
        _migrate_settings_columns(conn)
        conn.execute(
            """
            INSERT OR IGNORE INTO settings (
                id, base_currency, monthly_budget, exchange_rates, updated_at,
                rates_last_updated_at, rates_last_source, dashboard_layout_json
            )
            VALUES (1, ?, ?, ?, ?, '', 'manual', '')
            """,
            (
                DEFAULT_BASE_CURRENCY,
                DEFAULT_MONTHLY_BUDGET,
                json.dumps(DEFAULT_EXCHANGE_RATES),
                utc_now_iso(),
            ),
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS currencies (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                symbol TEXT NOT NULL,
                rate_to_base REAL NOT NULL CHECK (rate_to_base > 0),
                is_manual INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        _seed_currencies_if_empty(conn)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS templates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Другое',
                amount REAL NOT NULL CHECK (amount > 0),
                currency TEXT NOT NULL,
                billing_cycle TEXT NOT NULL CHECK (
                    billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')
                ),
                color TEXT NOT NULL DEFAULT '#0A84FF',
                icon TEXT NOT NULL DEFAULT 'layers',
                payment_method TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS payment_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                subscription_id INTEGER,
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
                UNIQUE (subscription_id, billing_date),
                FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_payment_history_billing_date "
            "ON payment_history(billing_date DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_payment_history_subscription_id "
            "ON payment_history(subscription_id)"
        )


def _get_base_currency_code(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT base_currency FROM settings WHERE id = 1").fetchone()
    if row is None or not row["base_currency"]:
        return DEFAULT_BASE_CURRENCY
    return str(row["base_currency"]).strip().upper()


def row_to_subscription_dict(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "category": str(row["category"]),
        "amount": float(row["amount"]),
        "currency": str(row["currency"]),
        "billing_cycle": str(row["billing_cycle"]),
        "next_billing_date": str(row["next_billing_date"]),
        "status": str(row["status"]),
        "payment_method": str(row["payment_method"] or ""),
        "color": str(row["color"] or "#6366f1"),
        "icon": str(row["icon"] or ""),
        "url": str(row["url"] or ""),
        "notes": str(row["notes"] or ""),
        "auto_renew": bool(row["auto_renew"]),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def fetch_all_subscriptions(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM subscriptions ORDER BY next_billing_date ASC, id ASC"
    ).fetchall()
    return [row_to_subscription_dict(r) for r in rows]


def fetch_subscription_by_id(
    conn: sqlite3.Connection, subscription_id: int
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        "SELECT * FROM subscriptions WHERE id = ?", (subscription_id,)
    ).fetchone()
    if row is None:
        return None
    return row_to_subscription_dict(row)


def count_subscriptions(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT COUNT(*) AS cnt FROM subscriptions").fetchone()
    return int(row["cnt"]) if row else 0


# ---------- Currencies ----------


def _row_to_currency_dict(
    row: sqlite3.Row,
    base_currency: str,
    subs_counts: Dict[str, int],
    tpl_counts: Dict[str, int],
) -> Dict[str, Any]:
    code = str(row["code"]).upper()
    is_base = code == base_currency
    return {
        "code": code,
        "name": str(row["name"]),
        "symbol": str(row["symbol"]),
        "rate_to_base": 1.0 if is_base else round(float(row["rate_to_base"]), 6),
        "is_manual": bool(row["is_manual"]),
        "is_base": is_base,
        "sort_order": int(row["sort_order"]),
        "subscriptions_count": int(subs_counts.get(code, 0)),
        "templates_count": int(tpl_counts.get(code, 0)),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _fetch_currency_usage_counts(
    conn: sqlite3.Connection,
) -> Dict[str, Dict[str, int]]:
    subs_rows = conn.execute(
        "SELECT UPPER(currency) AS code, COUNT(*) AS cnt FROM subscriptions GROUP BY UPPER(currency)"
    ).fetchall()
    tpl_rows = conn.execute(
        "SELECT UPPER(currency) AS code, COUNT(*) AS cnt FROM templates GROUP BY UPPER(currency)"
    ).fetchall()
    return {
        "subs": {str(r["code"]): int(r["cnt"]) for r in subs_rows},
        "tpls": {str(r["code"]): int(r["cnt"]) for r in tpl_rows},
    }


def list_currencies(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    base_currency = _get_base_currency_code(conn)
    counts = _fetch_currency_usage_counts(conn)
    rows = conn.execute(
        "SELECT * FROM currencies ORDER BY sort_order ASC, code ASC"
    ).fetchall()
    return [
        _row_to_currency_dict(r, base_currency, counts["subs"], counts["tpls"])
        for r in rows
    ]


def get_currency(conn: sqlite3.Connection, code: str) -> Optional[Dict[str, Any]]:
    normalized = code.strip().upper()
    row = conn.execute(
        "SELECT * FROM currencies WHERE code = ?", (normalized,)
    ).fetchone()
    if row is None:
        return None
    base_currency = _get_base_currency_code(conn)
    counts = _fetch_currency_usage_counts(conn)
    return _row_to_currency_dict(row, base_currency, counts["subs"], counts["tpls"])


def get_currency_codes(conn: sqlite3.Connection) -> List[str]:
    rows = conn.execute(
        "SELECT code FROM currencies ORDER BY sort_order ASC, code ASC"
    ).fetchall()
    return [str(r["code"]).upper() for r in rows]


def get_exchange_rates_map(
    conn: sqlite3.Connection, base_currency: Optional[str] = None
) -> Dict[str, float]:
    effective_base = (
        base_currency.strip().upper()
        if base_currency
        else _get_base_currency_code(conn)
    )
    rows = conn.execute(
        "SELECT code, rate_to_base FROM currencies ORDER BY sort_order ASC, code ASC"
    ).fetchall()
    if not rows:
        rates = dict(DEFAULT_EXCHANGE_RATES)
        rates[effective_base] = 1.0
        return rates
    rates: Dict[str, float] = {}
    for row in rows:
        code = str(row["code"]).upper()
        val = round(float(row["rate_to_base"]), 6)
        rates[code] = 1.0 if code == effective_base else (val if val > 0 else 1.0)
    rates[effective_base] = 1.0
    return rates


def create_currency(
    conn: sqlite3.Connection,
    code: str,
    name: str,
    symbol: str,
    rate_to_base: float,
    is_manual: bool = False,
    sort_order: int = 0,
) -> Dict[str, Any]:
    now = utc_now_iso()
    normalized_code = code.strip().upper()
    base_currency = _get_base_currency_code(conn)
    effective_rate = 1.0 if normalized_code == base_currency else round(float(rate_to_base), 6)
    conn.execute(
        """
        INSERT INTO currencies (
            code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            normalized_code,
            name.strip(),
            symbol.strip(),
            effective_rate,
            1 if is_manual else 0,
            int(sort_order),
            now,
            now,
        ),
    )
    created = get_currency(conn, normalized_code)
    assert created is not None
    return created


def update_currency(
    conn: sqlite3.Connection, code: str, updates: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    normalized_code = code.strip().upper()
    existing = get_currency(conn, normalized_code)
    if existing is None:
        return None
    if not updates:
        return existing

    columns: List[str] = []
    values: List[Any] = []
    for key in ("name", "symbol", "rate_to_base", "is_manual", "sort_order"):
        if key not in updates:
            continue
        value = updates[key]
        if key == "is_manual":
            columns.append("is_manual = ?")
            values.append(1 if value else 0)
        elif key == "rate_to_base":
            columns.append("rate_to_base = ?")
            values.append(round(float(value), 6))
        elif key == "sort_order":
            columns.append("sort_order = ?")
            values.append(int(value))
        else:
            columns.append(f"{key} = ?")
            values.append(str(value).strip())

    if not columns:
        return existing

    columns.append("updated_at = ?")
    values.append(utc_now_iso())
    values.append(normalized_code)

    conn.execute(
        f"UPDATE currencies SET {', '.join(columns)} WHERE code = ?",
        tuple(values),
    )
    return get_currency(conn, normalized_code)


def delete_currency(conn: sqlite3.Connection, code: str) -> bool:
    normalized_code = code.strip().upper()
    cursor = conn.execute("DELETE FROM currencies WHERE code = ?", (normalized_code,))
    return cursor.rowcount > 0


def rebase_currencies(
    conn: sqlite3.Connection, old_base: str, new_base: str
) -> None:
    old_code = old_base.strip().upper()
    new_code = new_base.strip().upper()
    if old_code == new_code:
        return

    new_base_row = conn.execute(
        "SELECT rate_to_base FROM currencies WHERE code = ?", (new_code,)
    ).fetchone()
    if new_base_row is None:
        raise ValueError(f"Валюта '{new_code}' не найдена")

    pivot = float(new_base_row["rate_to_base"])
    if not math.isfinite(pivot) or pivot <= 0:
        raise ValueError(f"Некорректный курс базовой валюты '{new_code}'")

    now = utc_now_iso()
    rows = conn.execute("SELECT code, rate_to_base FROM currencies").fetchall()
    for row in rows:
        code = str(row["code"]).upper()
        if code == new_code:
            new_rate = 1.0
        else:
            old_rate = float(row["rate_to_base"])
            new_rate = round(old_rate / pivot, 6)
            if not math.isfinite(new_rate) or new_rate <= 0:
                new_rate = 0.000001
        conn.execute(
            "UPDATE currencies SET rate_to_base = ?, updated_at = ? WHERE code = ?",
            (new_rate, now, code),
        )


def _sync_settings_exchange_rates_snapshot(conn: sqlite3.Connection) -> Dict[str, float]:
    rates = get_exchange_rates_map(conn)
    conn.execute(
        "UPDATE settings SET exchange_rates = ? WHERE id = 1",
        (json.dumps(rates),),
    )
    return rates


# ---------- Settings ----------


def get_settings(conn: sqlite3.Connection) -> Dict[str, Any]:
    row = conn.execute("SELECT * FROM settings WHERE id = 1").fetchone()
    if row is None:
        now = utc_now_iso()
        conn.execute(
            """
            INSERT OR IGNORE INTO settings (
                id, base_currency, monthly_budget, exchange_rates, updated_at,
                rates_last_updated_at, rates_last_source, dashboard_layout_json
            )
            VALUES (1, ?, ?, ?, ?, '', 'manual', '')
            """,
            (
                DEFAULT_BASE_CURRENCY,
                DEFAULT_MONTHLY_BUDGET,
                json.dumps(DEFAULT_EXCHANGE_RATES),
                now,
            ),
        )
        return {
            "base_currency": DEFAULT_BASE_CURRENCY,
            "monthly_budget": DEFAULT_MONTHLY_BUDGET,
            "exchange_rates": get_exchange_rates_map(conn),
            "rates_last_updated_at": "",
            "rates_last_source": "manual",
        }
    return {
        "base_currency": str(row["base_currency"]).strip().upper(),
        "monthly_budget": round(float(row["monthly_budget"]), 2),
        "exchange_rates": get_exchange_rates_map(conn),
        "rates_last_updated_at": str(row["rates_last_updated_at"] or ""),
        "rates_last_source": str(row["rates_last_source"] or "manual"),
    }


def save_settings(conn: sqlite3.Connection, updates: Dict[str, Any]) -> Dict[str, Any]:
    current = get_settings(conn)
    current_base = current["base_currency"]
    new_base = str(updates.get("base_currency", current_base)).strip().upper()
    monthly_budget = float(updates.get("monthly_budget", current["monthly_budget"]))
    now = utc_now_iso()

    if new_base != current_base:
        rebase_currencies(conn, current_base, new_base)

    rates_update = updates.get("exchange_rates")
    if isinstance(rates_update, dict):
        for raw_code, raw_rate in rates_update.items():
            code = str(raw_code).strip().upper()
            if code == new_base:
                conn.execute(
                    "UPDATE currencies SET rate_to_base = 1.0, updated_at = ? WHERE code = ?",
                    (now, code),
                )
            else:
                val = round(float(raw_rate), 6)
                conn.execute(
                    """
                    UPDATE currencies
                    SET rate_to_base = ?, is_manual = 1, updated_at = ?
                    WHERE code = ?
                    """,
                    (val, now, code),
                )

    rates_snapshot = get_exchange_rates_map(conn, base_currency=new_base)

    conn.execute(
        """
        UPDATE settings
        SET base_currency = ?, monthly_budget = ?, exchange_rates = ?, updated_at = ?
        WHERE id = 1
        """,
        (
            new_base,
            round(monthly_budget, 2),
            json.dumps(rates_snapshot),
            now,
        ),
    )
    return get_settings(conn)


def save_rates_metadata(
    conn: sqlite3.Connection, updated_at: str, source: str
) -> None:
    rates_snapshot = _sync_settings_exchange_rates_snapshot(conn)
    conn.execute(
        """
        UPDATE settings
        SET rates_last_updated_at = ?, rates_last_source = ?, exchange_rates = ?, updated_at = ?
        WHERE id = 1
        """,
        (updated_at, source, json.dumps(rates_snapshot), updated_at),
    )


# ---------- Dashboard Layout ----------


def _default_dashboard_layout() -> List[Dict[str, Any]]:
    from app.seed import DEFAULT_DASHBOARD_LAYOUT

    return copy.deepcopy(DEFAULT_DASHBOARD_LAYOUT)


def get_dashboard_layout(conn: sqlite3.Connection) -> Dict[str, Any]:
    row = conn.execute(
        "SELECT dashboard_layout_json, updated_at FROM settings WHERE id = 1"
    ).fetchone()
    if row is None:
        return {"widgets": _default_dashboard_layout(), "updated_at": ""}

    raw_json = str(row["dashboard_layout_json"] or "").strip()
    if not raw_json:
        return {"widgets": _default_dashboard_layout(), "updated_at": ""}

    try:
        parsed = json.loads(raw_json)
        if isinstance(parsed, list) and len(parsed) > 0:
            return {
                "widgets": parsed,
                "updated_at": str(row["updated_at"] or ""),
            }
    except json.JSONDecodeError:
        pass

    return {"widgets": _default_dashboard_layout(), "updated_at": ""}


def save_dashboard_layout(
    conn: sqlite3.Connection, widgets: List[Dict[str, Any]]
) -> Dict[str, Any]:
    now = utc_now_iso()
    conn.execute(
        """
        UPDATE settings
        SET dashboard_layout_json = ?, updated_at = ?
        WHERE id = 1
        """,
        (json.dumps(widgets, ensure_ascii=False), now),
    )
    return {"widgets": widgets, "updated_at": now}


def reset_dashboard_layout(conn: sqlite3.Connection) -> Dict[str, Any]:
    now = utc_now_iso()
    default_widgets = _default_dashboard_layout()
    conn.execute(
        """
        UPDATE settings
        SET dashboard_layout_json = '', updated_at = ?
        WHERE id = 1
        """,
        (now,),
    )
    return {"widgets": default_widgets, "updated_at": now}


# ---------- Templates ----------


def row_to_template_dict(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "category": str(row["category"]),
        "amount": round(float(row["amount"]), 2),
        "currency": str(row["currency"]).upper(),
        "billing_cycle": str(row["billing_cycle"]),
        "color": str(row["color"] or "#0a84ff"),
        "icon": str(row["icon"] or "layers"),
        "payment_method": str(row["payment_method"] or ""),
        "url": str(row["url"] or ""),
        "notes": str(row["notes"] or ""),
        "sort_order": int(row["sort_order"]),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def list_templates(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM templates ORDER BY sort_order ASC, id ASC"
    ).fetchall()
    return [row_to_template_dict(r) for r in rows]


def get_template_by_id(
    conn: sqlite3.Connection, template_id: int
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        "SELECT * FROM templates WHERE id = ?", (template_id,)
    ).fetchone()
    if row is None:
        return None
    return row_to_template_dict(row)


def count_templates(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT COUNT(*) AS cnt FROM templates").fetchone()
    return int(row["cnt"]) if row else 0


def create_template(conn: sqlite3.Connection, data: Dict[str, Any]) -> Dict[str, Any]:
    now = utc_now_iso()
    cursor = conn.execute(
        """
        INSERT INTO templates (
            name, category, amount, currency, billing_cycle,
            color, icon, payment_method, url, notes,
            sort_order, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            data["name"],
            data.get("category", "Другое"),
            float(data["amount"]),
            str(data["currency"]).upper(),
            data["billing_cycle"],
            data.get("color", "#0a84ff"),
            data.get("icon", "layers"),
            data.get("payment_method", ""),
            data.get("url", ""),
            data.get("notes", ""),
            int(data.get("sort_order", 0)),
            now,
            now,
        ),
    )
    created = get_template_by_id(conn, int(cursor.lastrowid))
    assert created is not None
    return created


def update_template(
    conn: sqlite3.Connection, template_id: int, updates: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    existing = get_template_by_id(conn, template_id)
    if existing is None:
        return None
    if not updates:
        return existing

    columns: List[str] = []
    values: List[Any] = []
    for key, value in updates.items():
        if key == "currency":
            columns.append("currency = ?")
            values.append(str(value).upper())
        elif key == "amount":
            columns.append("amount = ?")
            values.append(float(value))
        elif key == "sort_order":
            columns.append("sort_order = ?")
            values.append(int(value))
        else:
            columns.append(f"{key} = ?")
            values.append(value)

    columns.append("updated_at = ?")
    values.append(utc_now_iso())
    values.append(template_id)

    conn.execute(
        f"UPDATE templates SET {', '.join(columns)} WHERE id = ?",
        tuple(values),
    )
    return get_template_by_id(conn, template_id)


def delete_template(conn: sqlite3.Connection, template_id: int) -> bool:
    cursor = conn.execute("DELETE FROM templates WHERE id = ?", (template_id,))
    return cursor.rowcount > 0


# ---------- Payment History ----------


def row_to_payment_history_dict(row: sqlite3.Row) -> Dict[str, Any]:
    raw_sub_id = row["subscription_id"]
    return {
        "id": int(row["id"]),
        "subscription_id": int(raw_sub_id) if raw_sub_id is not None else None,
        "subscription_name": str(row["subscription_name"]),
        "category": str(row["category"]),
        "color": str(row["color"] or "#6366f1"),
        "icon": str(row["icon"] or "layers"),
        "amount": round(float(row["amount"]), 2),
        "currency": str(row["currency"]).upper(),
        "converted_amount": round(float(row["converted_amount"]), 2),
        "base_currency": str(row["base_currency"]).upper(),
        "billing_date": str(row["billing_date"]),
        "source": str(row["source"]),
        "created_at": str(row["created_at"]),
    }


def get_payment_by_id(
    conn: sqlite3.Connection, payment_id: int
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        "SELECT * FROM payment_history WHERE id = ?", (payment_id,)
    ).fetchone()
    if row is None:
        return None
    return row_to_payment_history_dict(row)


def get_payment_by_subscription_and_date(
    conn: sqlite3.Connection, subscription_id: int, billing_date: str
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        "SELECT * FROM payment_history WHERE subscription_id = ? AND billing_date = ?",
        (subscription_id, billing_date),
    ).fetchone()
    if row is None:
        return None
    return row_to_payment_history_dict(row)


def insert_payment_history(
    conn: sqlite3.Connection,
    *,
    subscription_id: Optional[int],
    subscription_name: str,
    category: str,
    color: str,
    icon: str,
    amount: float,
    currency: str,
    converted_amount: float,
    base_currency: str,
    billing_date: str,
    source: str,
) -> Optional[Dict[str, Any]]:
    now = utc_now_iso()
    cursor = conn.execute(
        """
        INSERT OR IGNORE INTO payment_history (
            subscription_id, subscription_name, category, color, icon,
            amount, currency, converted_amount, base_currency,
            billing_date, source, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            subscription_id,
            str(subscription_name),
            str(category or "Другое"),
            str(color or "#6366f1"),
            str(icon or "layers"),
            round(float(amount), 2),
            str(currency).strip().upper(),
            max(0.0, round(float(converted_amount), 2)),
            str(base_currency).strip().upper(),
            str(billing_date),
            str(source),
            now,
        ),
    )
    if cursor.rowcount == 0:
        return None
    return get_payment_by_id(conn, int(cursor.lastrowid))


def list_payment_history(
    conn: sqlite3.Connection,
    month: Optional[str] = None,
    limit: Optional[int] = 500,
) -> List[Dict[str, Any]]:
    params: List[Any] = []
    where_clause = ""
    if month:
        where_clause = "WHERE substr(billing_date, 1, 7) = ?"
        params.append(month.strip())
    limit_clause = ""
    if limit is not None:
        limit_clause = "LIMIT ?"
        params.append(int(limit))
    rows = conn.execute(
        f"""
        SELECT * FROM payment_history
        {where_clause}
        ORDER BY billing_date DESC, id DESC
        {limit_clause}
        """,
        tuple(params),
    ).fetchall()
    return [row_to_payment_history_dict(r) for r in rows]


def delete_payment_history(conn: sqlite3.Connection, payment_id: int) -> bool:
    cursor = conn.execute("DELETE FROM payment_history WHERE id = ?", (payment_id,))
    return cursor.rowcount > 0
