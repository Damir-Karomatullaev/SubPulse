from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from app.models import CATEGORY_COLORS

MONTHLY_MULTIPLIERS: Dict[str, float] = {
    "weekly": 52.0 / 12.0,
    "monthly": 1.0,
    "quarterly": 1.0 / 3.0,
    "yearly": 1.0 / 12.0,
}

MONTH_LABELS_RU: Tuple[str, ...] = (
    "",
    "Янв",
    "Фев",
    "Мар",
    "Апр",
    "Май",
    "Июн",
    "Июл",
    "Авг",
    "Сен",
    "Окт",
    "Ноя",
    "Дек",
)

MONTH_LABELS_RU_FULL: Tuple[str, ...] = (
    "",
    "Январь",
    "Февраль",
    "Март",
    "Апрель",
    "Май",
    "Июнь",
    "Июль",
    "Август",
    "Сентябрь",
    "Октябрь",
    "Ноябрь",
    "Декабрь",
)


def convert_currency(
    amount: float,
    from_currency: str,
    to_currency: str,
    exchange_rates: Dict[str, float],
) -> float:
    src = from_currency.upper()
    dst = to_currency.upper()
    if src == dst:
        return float(amount)
    src_rate = float(exchange_rates.get(src, 1.0))
    dst_rate = float(exchange_rates.get(dst, 1.0))
    if src_rate <= 0:
        src_rate = 1.0
    if dst_rate <= 0:
        dst_rate = 1.0
    return float(amount) * src_rate / dst_rate


def monthly_factor(billing_cycle: str) -> float:
    return MONTHLY_MULTIPLIERS.get(billing_cycle, 1.0)


def enrich_subscription(
    sub: Dict[str, Any],
    base_currency: str,
    exchange_rates: Dict[str, float],
    today: Optional[date] = None,
) -> Dict[str, Any]:
    ref_today = today or date.today()
    amount_in_base_raw = convert_currency(
        float(sub["amount"]),
        str(sub["currency"]),
        base_currency,
        exchange_rates,
    )
    factor = monthly_factor(str(sub["billing_cycle"]))
    monthly_raw = amount_in_base_raw * factor
    yearly_raw = monthly_raw * 12.0

    billing_date = date.fromisoformat(str(sub["next_billing_date"]))
    days_until = (billing_date - ref_today).days

    enriched = dict(sub)
    enriched["amount"] = round(float(sub["amount"]), 2)
    enriched["amount_in_base"] = round(amount_in_base_raw, 2)
    enriched["monthly_equivalent"] = round(monthly_raw, 2)
    enriched["yearly_equivalent"] = round(yearly_raw, 2)
    enriched["days_until_billing"] = int(days_until)
    return enriched


def _add_months_anchored(
    base_year: int, base_month: int, anchor_day: int, month_offset: int
) -> date:
    total_months = (base_year * 12 + (base_month - 1)) + month_offset
    year = total_months // 12
    month = (total_months % 12) + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(anchor_day, last_day))


def _occurrence_at_step(anchor: date, billing_cycle: str, step: int) -> date:
    if billing_cycle == "weekly":
        return anchor + timedelta(weeks=step)
    if billing_cycle == "monthly":
        return _add_months_anchored(anchor.year, anchor.month, anchor.day, step)
    if billing_cycle == "quarterly":
        return _add_months_anchored(anchor.year, anchor.month, anchor.day, step * 3)
    if billing_cycle == "yearly":
        return _add_months_anchored(anchor.year, anchor.month, anchor.day, step * 12)
    return _add_months_anchored(anchor.year, anchor.month, anchor.day, step)


def build_forecast_12m(
    active_subs: List[Dict[str, Any]],
    base_currency: str,
    exchange_rates: Dict[str, float],
    normalized_monthly_raw: float,
    today: Optional[date] = None,
) -> List[Dict[str, Any]]:
    ref_today = today or date.today()
    start_year, start_month = ref_today.year, ref_today.month

    months_meta: List[Tuple[str, str]] = []
    month_keys_index: Dict[str, int] = {}
    actual_totals: List[float] = [0.0] * 12
    charges_counts: List[int] = [0] * 12

    for offset in range(12):
        total_m = (start_year * 12 + (start_month - 1)) + offset
        y = total_m // 12
        m = (total_m % 12) + 1
        key = f"{y:04d}-{m:02d}"
        label = f"{MONTH_LABELS_RU[m]} {y % 100:02d}"
        months_meta.append((key, label))
        month_keys_index[key] = offset

    window_start = date(start_year, start_month, 1)
    end_total_m = (start_year * 12 + (start_month - 1)) + 11
    end_y = end_total_m // 12
    end_m = (end_total_m % 12) + 1
    window_end = date(end_y, end_m, calendar.monthrange(end_y, end_m)[1])

    for sub in active_subs:
        anchor = date.fromisoformat(str(sub["next_billing_date"]))
        cycle = str(sub["billing_cycle"])
        amount_base = convert_currency(
            float(sub["amount"]),
            str(sub["currency"]),
            base_currency,
            exchange_rates,
        )

        # Jump forward cleanly if next_billing_date is before the forecast window.
        step = 0
        if anchor < window_start:
            if cycle == "weekly":
                days_behind = (window_start - anchor).days
                step = days_behind // 7
            elif cycle == "monthly":
                step = max(
                    0,
                    (window_start.year - anchor.year) * 12
                    + (window_start.month - anchor.month)
                    - 1,
                )
            elif cycle == "quarterly":
                months_behind = (window_start.year - anchor.year) * 12 + (
                    window_start.month - anchor.month
                )
                step = max(0, (months_behind // 3) - 1)
            elif cycle == "yearly":
                step = max(0, (window_start.year - anchor.year) - 1)

        while True:
            occ = _occurrence_at_step(anchor, cycle, step)
            if occ > window_end:
                break
            if occ >= window_start:
                key = f"{occ.year:04d}-{occ.month:02d}"
                idx = month_keys_index.get(key)
                if idx is not None:
                    actual_totals[idx] += amount_base
                    charges_counts[idx] += 1
            step += 1

    normalized_val = round(normalized_monthly_raw, 2)
    cumulative_raw = 0.0
    forecast: List[Dict[str, Any]] = []
    for idx, (key, label) in enumerate(months_meta):
        cumulative_raw += actual_totals[idx]
        forecast.append(
            {
                "month": key,
                "label": label,
                "actual_total": round(actual_totals[idx], 2),
                "normalized_total": normalized_val,
                "cumulative_total": round(cumulative_raw, 2),
                "charges_count": charges_counts[idx],
            }
        )
    return forecast


def build_dashboard_summary(
    subscriptions: List[Dict[str, Any]],
    settings: Dict[str, Any],
    today: Optional[date] = None,
) -> Dict[str, Any]:
    ref_today = today or date.today()
    base_currency = str(settings["base_currency"])
    monthly_budget = round(float(settings["monthly_budget"]), 2)
    exchange_rates = dict(settings["exchange_rates"])

    enriched_all = [
        enrich_subscription(s, base_currency, exchange_rates, ref_today)
        for s in subscriptions
    ]
    active_raw = [s for s in subscriptions if s["status"] == "active"]
    active_enriched = [s for s in enriched_all if s["status"] == "active"]
    paused_count = len(enriched_all) - len(active_enriched)

    monthly_total_raw = 0.0
    yearly_total_raw = 0.0
    category_buckets: Dict[str, Dict[str, Any]] = {}

    for sub in active_raw:
        amount_base_raw = convert_currency(
            float(sub["amount"]),
            str(sub["currency"]),
            base_currency,
            exchange_rates,
        )
        m_raw = amount_base_raw * monthly_factor(str(sub["billing_cycle"]))
        y_raw = m_raw * 12.0
        monthly_total_raw += m_raw
        yearly_total_raw += y_raw

        cat = str(sub["category"])
        if cat not in category_buckets:
            category_buckets[cat] = {
                "category": cat,
                "monthly_raw": 0.0,
                "yearly_raw": 0.0,
                "count": 0,
                "color": CATEGORY_COLORS.get(cat, str(sub.get("color") or "#64748b")),
            }
        category_buckets[cat]["monthly_raw"] += m_raw
        category_buckets[cat]["yearly_raw"] += y_raw
        category_buckets[cat]["count"] += 1

    by_category: List[Dict[str, Any]] = []
    for bucket in category_buckets.values():
        share = (
            (bucket["monthly_raw"] / monthly_total_raw) * 100.0
            if monthly_total_raw > 0
            else 0.0
        )
        by_category.append(
            {
                "category": bucket["category"],
                "monthly_amount": round(bucket["monthly_raw"], 2),
                "yearly_amount": round(bucket["yearly_raw"], 2),
                "share_pct": round(share, 1),
                "count": bucket["count"],
                "color": bucket["color"],
            }
        )
    by_category.sort(key=lambda item: (-item["monthly_amount"], item["category"]))

    top_category: Optional[Dict[str, Any]] = None
    if by_category:
        top = by_category[0]
        top_category = {
            "category": top["category"],
            "monthly_amount": top["monthly_amount"],
            "share_pct": top["share_pct"],
            "count": top["count"],
            "color": top["color"],
        }

    upcoming_7d_items = sorted(
        [s for s in active_enriched if s["days_until_billing"] <= 7],
        key=lambda item: (item["days_until_billing"], item["name"].lower()),
    )
    upcoming_30d_items = sorted(
        [s for s in active_enriched if s["days_until_billing"] <= 30],
        key=lambda item: (item["days_until_billing"], item["name"].lower()),
    )
    upcoming_90d_items = sorted(
        [s for s in active_enriched if s["days_until_billing"] <= 90],
        key=lambda item: (item["days_until_billing"], item["name"].lower()),
    )

    overdue_items = [s for s in active_enriched if s["days_until_billing"] < 0]
    overdue_count = len(overdue_items)
    overdue_total_raw = sum(
        convert_currency(
            float(s["amount"]), str(s["currency"]), base_currency, exchange_rates
        )
        for s in overdue_items
    )

    upcoming_7d_total_raw = sum(
        convert_currency(
            float(s["amount"]), str(s["currency"]), base_currency, exchange_rates
        )
        for s in upcoming_7d_items
    )

    monthly_total = round(monthly_total_raw, 2)
    yearly_total = round(yearly_total_raw, 2)
    budget_usage_pct = (
        round((monthly_total_raw / monthly_budget) * 100.0, 1)
        if monthly_budget > 0
        else 0.0
    )

    forecast_12m = build_forecast_12m(
        active_raw,
        base_currency,
        exchange_rates,
        monthly_total_raw,
        ref_today,
    )

    return {
        "base_currency": base_currency,
        "monthly_total": monthly_total,
        "yearly_total": yearly_total,
        "monthly_budget": monthly_budget,
        "budget_usage_pct": budget_usage_pct,
        "active_count": len(active_enriched),
        "paused_count": paused_count,
        "upcoming_7d_total": round(upcoming_7d_total_raw, 2),
        "upcoming_7d_count": len(upcoming_7d_items),
        "upcoming_7d_items": upcoming_7d_items,
        "upcoming_30d_items": upcoming_30d_items,
        "upcoming_90d_items": upcoming_90d_items,
        "overdue_count": overdue_count,
        "overdue_total": round(overdue_total_raw, 2),
        "top_category": top_category,
        "by_category": by_category,
        "forecast_12m": forecast_12m,
    }
