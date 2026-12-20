from __future__ import annotations

import re
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException, Query, status

from app.analytics import MONTH_LABELS_RU_FULL, convert_currency
from app.database import (
    db_session,
    delete_payment_history,
    get_settings,
    list_payment_history,
)
from app.models import (
    DeleteResponse,
    PaymentHistoryListResponse,
    PaymentMonthSummary,
)
from app.rollover import run_auto_rollover

router = APIRouter(prefix="/payments", tags=["payments"])

_MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _format_month_label(month_key: str) -> str:
    try:
        year_str, month_str = month_key.split("-", 1)
        month_idx = int(month_str)
        if 1 <= month_idx <= 12:
            return f"{MONTH_LABELS_RU_FULL[month_idx]} {year_str}"
    except ValueError:
        pass
    return month_key


def _item_amount_in_base(
    item: Dict[str, Any],
    base_currency: str,
    exchange_rates: Dict[str, float],
) -> float:
    if str(item["base_currency"]).upper() == base_currency.upper():
        return float(item["converted_amount"])
    return convert_currency(
        float(item["amount"]),
        str(item["currency"]),
        base_currency,
        exchange_rates,
    )


@router.get("", response_model=PaymentHistoryListResponse)
def list_payments(
    month: str = Query(default="", max_length=7),
    limit: int = Query(default=500, ge=1, le=5000),
) -> PaymentHistoryListResponse:
    month_filter = month.strip()
    if month_filter and not _MONTH_RE.match(month_filter):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Параметр month должен быть в формате YYYY-MM",
        )

    with db_session() as conn:
        run_auto_rollover(conn)
        settings = get_settings(conn)
        all_payments = list_payment_history(conn, month=None, limit=None)

    base_currency = str(settings["base_currency"])
    exchange_rates = dict(settings["exchange_rates"])

    months_buckets: Dict[str, Dict[str, Any]] = {}
    for payment in all_payments:
        m_key = str(payment["billing_date"])[:7]
        if m_key not in months_buckets:
            months_buckets[m_key] = {"count": 0, "total_raw": 0.0}
        months_buckets[m_key]["count"] += 1
        months_buckets[m_key]["total_raw"] += _item_amount_in_base(
            payment, base_currency, exchange_rates
        )

    months: List[PaymentMonthSummary] = [
        PaymentMonthSummary(
            month=m_key,
            label=_format_month_label(m_key),
            count=months_buckets[m_key]["count"],
            total_converted=round(months_buckets[m_key]["total_raw"], 2),
        )
        for m_key in sorted(months_buckets.keys(), reverse=True)
    ]

    if month_filter:
        prefix = f"{month_filter}-"
        filtered = [p for p in all_payments if str(p["billing_date"]).startswith(prefix)]
    else:
        filtered = all_payments

    items = filtered[:limit]
    total_converted = round(
        sum(
            _item_amount_in_base(p, base_currency, exchange_rates)
            for p in items
        ),
        2,
    )

    return PaymentHistoryListResponse(
        base_currency=base_currency,
        items=items,
        total_count=len(items),
        total_converted=total_converted,
        months=months,
    )


@router.delete("/{payment_id}", response_model=DeleteResponse)
def delete_payment(payment_id: int) -> DeleteResponse:
    with db_session() as conn:
        deleted = delete_payment_history(conn, payment_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Запись о платеже не найдена",
        )
    return DeleteResponse(deleted=True, id=payment_id)
