from __future__ import annotations

import sqlite3
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

from app.database import (
    count_subscriptions,
    count_templates,
    get_local_device_id,
    new_uuid,
    utc_now_iso,
)

DEFAULT_TEMPLATES: List[Dict[str, Any]] = [
    {
        "name": "Netflix",
        "category": "Стриминг",
        "amount": 15.49,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#FF453A",
        "icon": "film",
        "url": "https://www.netflix.com",
    },
    {
        "name": "Spotify",
        "category": "Музыка",
        "amount": 11.99,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#30D158",
        "icon": "music",
        "url": "https://open.spotify.com",
    },
    {
        "name": "ChatGPT Plus",
        "category": "AI и разработка",
        "amount": 20.0,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#0A84FF",
        "icon": "sparkles",
        "url": "https://chatgpt.com",
    },
    {
        "name": "iCloud+",
        "category": "Облако",
        "amount": 2.99,
        "currency": "EUR",
        "billing_cycle": "monthly",
        "color": "#64D2FF",
        "icon": "cloud",
        "url": "https://www.icloud.com",
    },
    {
        "name": "Notion",
        "category": "Продуктивность",
        "amount": 10.0,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#8E8E93",
        "icon": "layers",
        "url": "https://www.notion.so",
    },
    {
        "name": "Figma",
        "category": "Продуктивность",
        "amount": 15.0,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#BF5AF2",
        "icon": "pen",
        "url": "https://www.figma.com",
    },
    {
        "name": "GitHub Copilot",
        "category": "AI и разработка",
        "amount": 10.0,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#5E5CE6",
        "icon": "code",
        "url": "https://github.com/features/copilot",
    },
    {
        "name": "YouTube Premium",
        "category": "Стриминг",
        "amount": 13.99,
        "currency": "USD",
        "billing_cycle": "monthly",
        "color": "#FF375F",
        "icon": "tv",
        "url": "https://www.youtube.com/premium",
    },
    {
        "name": "Яндекс Плюс",
        "category": "Стриминг",
        "amount": 399.0,
        "currency": "RUB",
        "billing_cycle": "monthly",
        "color": "#FF9F0A",
        "icon": "zap",
        "url": "https://plus.yandex.ru",
    },
]

DEFAULT_DASHBOARD_LAYOUT: List[Dict[str, Any]] = [
    {
        "id": "kpi_monthly",
        "type": "kpi_monthly",
        "visible": True,
        "width": "compact",
        "settings": {},
    },
    {
        "id": "kpi_yearly",
        "type": "kpi_yearly",
        "visible": True,
        "width": "compact",
        "settings": {},
    },
    {
        "id": "kpi_upcoming",
        "type": "kpi_upcoming",
        "visible": True,
        "width": "compact",
        "settings": {"days": 7},
    },
    {
        "id": "kpi_top_category",
        "type": "kpi_top_category",
        "visible": True,
        "width": "compact",
        "settings": {},
    },
    {
        "id": "category_chart",
        "type": "category_chart",
        "visible": True,
        "width": "medium",
        "settings": {},
    },
    {
        "id": "forecast_chart",
        "type": "forecast_chart",
        "visible": True,
        "width": "large",
        "settings": {"forecast_mode": "actual_total", "chart_kind": "bar"},
    },
    {
        "id": "upcoming_list",
        "type": "upcoming_list",
        "visible": True,
        "width": "wide",
        "settings": {"days": 7},
    },
]


def build_demo_subscriptions(reference_date: Optional[date] = None) -> List[Dict[str, Any]]:
    today = reference_date or date.today()

    def in_days(days: int) -> str:
        return (today + timedelta(days=days)).isoformat()

    return [
        {
            "name": "iCloud+ 2 ТБ",
            "category": "Облако",
            "amount": 599.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(1),
            "status": "active",
            "payment_method": "Мир *8821",
            "color": "#0ea5e9",
            "icon": "cloud",
            "url": "https://www.icloud.com",
            "notes": "Семейный доступ, резервные копии iPhone и Mac",
            "auto_renew": True,
        },
        {
            "name": "ChatGPT Plus",
            "category": "AI и разработка",
            "amount": 20.0,
            "currency": "USD",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(2),
            "status": "active",
            "payment_method": "Visa *4242",
            "color": "#10a37f",
            "icon": "sparkles",
            "url": "https://chatgpt.com",
            "notes": "Рабочий ассистент для анализа и кода",
            "auto_renew": True,
        },
        {
            "name": "GitHub Copilot",
            "category": "AI и разработка",
            "amount": 10.0,
            "currency": "USD",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(5),
            "status": "active",
            "payment_method": "Visa *4242",
            "color": "#6e40c9",
            "icon": "code",
            "url": "https://github.com/features/copilot",
            "notes": "Автодополнение и чат в IDE",
            "auto_renew": True,
        },
        {
            "name": "Яндекс Плюс",
            "category": "Стриминг",
            "amount": 399.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(6),
            "status": "active",
            "payment_method": "Мир *8821",
            "color": "#f59e0b",
            "icon": "tv",
            "url": "https://plus.yandex.ru",
            "notes": "Музыка, кешбэк в Такси и Маркете",
            "auto_renew": True,
        },
        {
            "name": "Spotify",
            "category": "Музыка",
            "amount": 10.99,
            "currency": "EUR",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(12),
            "status": "active",
            "payment_method": "Mastercard *1904",
            "color": "#1db954",
            "icon": "music",
            "url": "https://open.spotify.com",
            "notes": "Individual план без рекламы",
            "auto_renew": True,
        },
        {
            "name": "Netflix Standard",
            "category": "Стриминг",
            "amount": 15.49,
            "currency": "EUR",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(16),
            "status": "active",
            "payment_method": "Mastercard *1904",
            "color": "#e50914",
            "icon": "film",
            "url": "https://www.netflix.com",
            "notes": "Full HD на два устройства",
            "auto_renew": True,
        },
        {
            "name": "World Class Онлайн",
            "category": "Фитнес",
            "amount": 1990.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(19),
            "status": "active",
            "payment_method": "СБП",
            "color": "#ec4899",
            "icon": "dumbbell",
            "url": "https://www.worldclass.ru",
            "notes": "Онлайн-тренировки и растяжка дома",
            "auto_renew": True,
        },
        {
            "name": "Notion Plus",
            "category": "Продуктивность",
            "amount": 120.0,
            "currency": "USD",
            "billing_cycle": "yearly",
            "next_billing_date": in_days(22),
            "status": "active",
            "payment_method": "Visa *4242",
            "color": "#6366f1",
            "icon": "file-text",
            "url": "https://www.notion.so",
            "notes": "Годовая оплата личной базы знаний",
            "auto_renew": True,
        },
        {
            "name": "Figma Professional",
            "category": "Продуктивность",
            "amount": 45.0,
            "currency": "USD",
            "billing_cycle": "quarterly",
            "next_billing_date": in_days(27),
            "status": "active",
            "payment_method": "Visa *4242",
            "color": "#f24e1e",
            "icon": "pen-tool",
            "url": "https://www.figma.com",
            "notes": "Ежеквартальное списание за дизайн-проекты",
            "auto_renew": True,
        },
        {
            "name": "Кинопоиск HD",
            "category": "Стриминг",
            "amount": 2990.0,
            "currency": "RUB",
            "billing_cycle": "yearly",
            "next_billing_date": in_days(48),
            "status": "active",
            "payment_method": "Мир *8821",
            "color": "#ff5500",
            "icon": "clapperboard",
            "url": "https://hd.kinopoisk.ru",
            "notes": "Годовой абонемент на фильмы и сериалы",
            "auto_renew": True,
        },
        {
            "name": "Readwise",
            "category": "Новости",
            "amount": 7.99,
            "currency": "USD",
            "billing_cycle": "monthly",
            "next_billing_date": in_days(35),
            "status": "paused",
            "payment_method": "Visa *4242",
            "color": "#d97706",
            "icon": "book-open",
            "url": "https://readwise.io",
            "notes": "На паузе до возвращения к активному чтению",
            "auto_renew": False,
        },
        {
            "name": "PlayStation Plus",
            "category": "Игры",
            "amount": 64.99,
            "currency": "EUR",
            "billing_cycle": "quarterly",
            "next_billing_date": in_days(62),
            "status": "paused",
            "payment_method": "Mastercard *1904",
            "color": "#8b5cf6",
            "icon": "gamepad-2",
            "url": "https://www.playstation.com/ps-plus",
            "notes": "Приостановлена на время загруженного квартала",
            "auto_renew": False,
        },
    ]


def _insert_demo_rows(
    conn: sqlite3.Connection, reference_date: Optional[date] = None
) -> int:
    items = build_demo_subscriptions(reference_date)
    now = utc_now_iso()
    device_id = get_local_device_id(conn)
    conn.executemany(
        """
        INSERT INTO subscriptions (
            uuid, name, category, amount, currency, billing_cycle,
            next_billing_date, status, payment_method, color,
            icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        [
            (
                new_uuid(),
                item["name"],
                item["category"],
                item["amount"],
                item["currency"],
                item["billing_cycle"],
                item["next_billing_date"],
                item["status"],
                item["payment_method"],
                item["color"],
                item["icon"],
                item["url"],
                item["notes"],
                1 if item["auto_renew"] else 0,
                now,
                now,
                device_id,
            )
            for item in items
        ],
    )
    return len(items)


def seed_if_empty(
    conn: sqlite3.Connection, reference_date: Optional[date] = None
) -> int:
    if count_subscriptions(conn) > 0:
        return 0
    return _insert_demo_rows(conn, reference_date)


def seed_templates_if_empty(conn: sqlite3.Connection) -> int:
    if count_templates(conn) > 0:
        return 0
    now = utc_now_iso()
    device_id = get_local_device_id(conn)
    conn.executemany(
        """
        INSERT INTO templates (
            uuid, name, category, amount, currency, billing_cycle,
            color, icon, payment_method, url, notes,
            sort_order, created_at, updated_at, updated_by, deleted_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        [
            (
                new_uuid(),
                tpl["name"],
                tpl["category"],
                float(tpl["amount"]),
                tpl["currency"],
                tpl["billing_cycle"],
                tpl["color"],
                tpl["icon"],
                tpl.get("payment_method", ""),
                tpl.get("url", ""),
                tpl.get("notes", ""),
                idx,
                now,
                now,
                device_id,
            )
            for idx, tpl in enumerate(DEFAULT_TEMPLATES)
        ],
    )
    return len(DEFAULT_TEMPLATES)


def reset_demo_data(
    conn: sqlite3.Connection, reference_date: Optional[date] = None
) -> int:
    conn.execute("DELETE FROM subscriptions")
    has_seq = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'"
    ).fetchone()
    if has_seq:
        conn.execute("DELETE FROM sqlite_sequence WHERE name = 'subscriptions'")
    return _insert_demo_rows(conn, reference_date)
