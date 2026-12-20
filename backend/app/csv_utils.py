from __future__ import annotations

import csv
import io
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Set, Tuple

from pydantic import ValidationError

from app.models import SubscriptionCreate

CSV_HEADERS: Tuple[str, ...] = (
    "name",
    "category",
    "amount",
    "currency",
    "billing_cycle",
    "next_billing_date",
    "status",
    "payment_method",
    "color",
    "icon",
    "url",
    "notes",
    "auto_renew",
)

UTF8_BOM = "\ufeff"


def _format_bool(value: Any) -> str:
    return "true" if bool(value) else "false"


def _parse_bool(raw: Optional[str], default: bool = True) -> bool:
    if raw is None:
        return default
    cleaned = raw.strip().lower()
    if cleaned == "":
        return default
    if cleaned in ("true", "1", "yes", "y", "да", "д"):
        return True
    if cleaned in ("false", "0", "no", "n", "нет", "н"):
        return False
    raise ValueError(f"Некорректное булево значение auto_renew: '{raw}'")


def _parse_amount_str(raw: str, delimiter: str) -> float:
    cleaned = raw.strip().replace("\u00a0", "").replace(" ", "")
    if not cleaned:
        raise ValueError("Сумма не указана")
    if "," in cleaned and "." not in cleaned:
        cleaned = cleaned.replace(",", ".")
    elif "," in cleaned and "." in cleaned and delimiter == ";":
        cleaned = cleaned.replace(".", "").replace(",", ".")
    try:
        return float(cleaned)
    except ValueError as exc:
        raise ValueError(f"Некорректная сумма: '{raw}'") from exc


def export_subscriptions_csv(items: List[Dict[str, Any]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=",", lineterminator="\r\n")
    writer.writerow(CSV_HEADERS)
    for item in items:
        writer.writerow(
            [
                item.get("name", ""),
                item.get("category", "Другое"),
                item.get("amount", 0),
                item.get("currency", "RUB"),
                item.get("billing_cycle", "monthly"),
                item.get("next_billing_date", ""),
                item.get("status", "active"),
                item.get("payment_method", ""),
                item.get("color", ""),
                item.get("icon", ""),
                item.get("url", ""),
                item.get("notes", ""),
                _format_bool(item.get("auto_renew", True)),
            ]
        )
    return UTF8_BOM + buffer.getvalue()


def generate_template_csv(reference_date: Optional[date] = None) -> str:
    today = reference_date or date.today()
    examples = [
        {
            "name": "ChatGPT Plus",
            "category": "AI и разработка",
            "amount": 20.0,
            "currency": "USD",
            "billing_cycle": "monthly",
            "next_billing_date": (today + timedelta(days=5)).isoformat(),
            "status": "active",
            "payment_method": "Visa *4242",
            "color": "#10a37f",
            "icon": "sparkles",
            "url": "https://chatgpt.com",
            "notes": "Пример подписки в USD",
            "auto_renew": True,
        },
        {
            "name": "Яндекс Плюс",
            "category": "Стриминг",
            "amount": 399.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": (today + timedelta(days=12)).isoformat(),
            "status": "active",
            "payment_method": "Мир *8821",
            "color": "#f59e0b",
            "icon": "tv",
            "url": "https://plus.yandex.ru",
            "notes": "Пример подписки в RUB",
            "auto_renew": True,
        },
    ]
    return export_subscriptions_csv(examples)


def _decode_csv_bytes(content: bytes) -> str:
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return content.decode("cp1251", errors="replace")


def _detect_delimiter(text: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            semicolons = stripped.count(";")
            commas = stripped.count(",")
            return ";" if semicolons > commas else ","
    return ","


def parse_and_validate_csv(
    content: bytes,
    allowed_currencies: Optional[Set[str]] = None,
) -> Tuple[List[SubscriptionCreate], int, List[str]]:
    if not content or not content.strip():
        return [], 0, ["CSV-файл пуст"]

    text = _decode_csv_bytes(content)
    lines = text.splitlines()
    # Skip leading empty lines so DictReader picks up the real header line.
    first_non_empty = 0
    while first_non_empty < len(lines) and not lines[first_non_empty].strip():
        first_non_empty += 1
    if first_non_empty >= len(lines):
        return [], 0, ["CSV-файл не содержит данных"]

    cleaned_text = "\n".join(lines[first_non_empty:])
    delimiter = _detect_delimiter(cleaned_text)

    reader = csv.DictReader(io.StringIO(cleaned_text), delimiter=delimiter)
    if not reader.fieldnames:
        return [], 0, ["Не удалось определить заголовки CSV"]

    normalized_headers = [
        (h or "").replace(UTF8_BOM, "").strip().lower() for h in reader.fieldnames
    ]
    required_headers = {"name", "amount", "next_billing_date"}
    missing = sorted(required_headers - set(normalized_headers))
    if missing:
        return (
            [],
            0,
            [f"Отсутствуют обязательные колонки: {', '.join(missing)}"],
        )

    valid_items: List[SubscriptionCreate] = []
    errors: List[str] = []
    skipped = 0

    for row_index, raw_row in enumerate(reader, start=first_non_empty + 2):
        if raw_row is None:
            continue
        row: Dict[str, str] = {}
        for key, value in raw_row.items():
            if key is None:
                continue
            norm_key = key.replace(UTF8_BOM, "").strip().lower()
            if isinstance(value, str):
                row[norm_key] = value.strip()
            elif value is None:
                row[norm_key] = ""
            else:
                row[norm_key] = str(value).strip()

        if not any(v for v in row.values()):
            continue

        try:
            amount_val = _parse_amount_str(row.get("amount", ""), delimiter)
            auto_renew_val = _parse_bool(row.get("auto_renew"), default=True)

            payload: Dict[str, Any] = {
                "name": row.get("name", ""),
                "category": row.get("category") or "Другое",
                "amount": amount_val,
                "currency": row.get("currency") or "RUB",
                "billing_cycle": row.get("billing_cycle") or "monthly",
                "next_billing_date": row.get("next_billing_date", ""),
                "status": row.get("status") or "active",
                "payment_method": row.get("payment_method", ""),
                "color": row.get("color") or None,
                "icon": row.get("icon", ""),
                "url": row.get("url", ""),
                "notes": row.get("notes", ""),
                "auto_renew": auto_renew_val,
            }
            item = SubscriptionCreate.model_validate(payload)
            if (
                allowed_currencies is not None
                and item.currency not in allowed_currencies
            ):
                raise ValueError(
                    f"currency: Валюта '{item.currency}' не найдена в справочнике валют"
                )
            valid_items.append(item)
        except ValidationError as exc:
            skipped += 1
            messages = []
            for err in exc.errors():
                loc = ".".join(str(p) for p in err.get("loc", ()))
                msg = err.get("msg", "некорректное значение")
                messages.append(f"{loc}: {msg}" if loc else msg)
            errors.append(f"Строка {row_index}: {'; '.join(messages)}")
        except ValueError as exc:
            skipped += 1
            errors.append(f"Строка {row_index}: {exc}")

    return valid_items, skipped, errors
