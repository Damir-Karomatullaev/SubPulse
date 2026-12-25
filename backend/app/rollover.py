from __future__ import annotations

import sqlite3
from datetime import date
from typing import Any, Dict, Optional

from app.analytics import _occurrence_at_step, convert_currency
from app.database import (
    fetch_subscription_by_id,
    get_local_device_id,
    get_payment_by_subscription_and_date,
    get_settings,
    insert_payment_history,
    row_to_subscription_dict,
    utc_now_iso,
)

MAX_ROLLOVER_STEPS = 1200


def run_auto_rollover(
    conn: sqlite3.Connection,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    ref_today = today or date.today()
    today_iso = ref_today.isoformat()
    settings = get_settings(conn)
    base_currency = str(settings["base_currency"])
    exchange_rates = dict(settings["exchange_rates"])

    rows = conn.execute(
        """
        SELECT * FROM subscriptions
        WHERE status = 'active' AND auto_renew = 1 AND deleted_at IS NULL AND next_billing_date < ?
        ORDER BY next_billing_date ASC, id ASC
        """,
        (today_iso,),
    ).fetchall()
    device_id = get_local_device_id(conn)

    rolled_subscriptions = 0
    created_payments = 0

    for row in rows:
        sub = row_to_subscription_dict(row)
        anchor = date.fromisoformat(sub["next_billing_date"])
        cycle = str(sub["billing_cycle"])
        converted_amount = max(
            0.0,
            round(
                convert_currency(
                    float(sub["amount"]),
                    str(sub["currency"]),
                    base_currency,
                    exchange_rates,
                ),
                2,
            ),
        )

        new_next_date: Optional[date] = None
        for step in range(MAX_ROLLOVER_STEPS):
            occ = _occurrence_at_step(anchor, cycle, step)
            if occ >= ref_today:
                new_next_date = occ
                break
            inserted = insert_payment_history(
                conn,
                subscription_id=sub["id"],
                subscription_uuid=sub.get("uuid") or None,
                subscription_name=sub["name"],
                category=sub["category"],
                color=sub["color"],
                icon=sub["icon"] or "layers",
                amount=sub["amount"],
                currency=sub["currency"],
                converted_amount=converted_amount,
                base_currency=base_currency,
                billing_date=occ.isoformat(),
                source="auto",
            )
            if inserted is not None:
                created_payments += 1

        if new_next_date is None:
            new_next_date = _occurrence_at_step(anchor, cycle, MAX_ROLLOVER_STEPS)

        new_next_iso = new_next_date.isoformat()
        if new_next_iso != sub["next_billing_date"]:
            conn.execute(
                "UPDATE subscriptions SET next_billing_date = ?, updated_at = ?, updated_by = ? WHERE id = ?",
                (new_next_iso, utc_now_iso(), device_id, sub["id"]),
            )
            rolled_subscriptions += 1

    return {
        "rolled_subscriptions": rolled_subscriptions,
        "created_payments": created_payments,
    }


def mark_subscription_paid(
    conn: sqlite3.Connection,
    subscription_id: int,
    today: Optional[date] = None,
) -> Optional[Dict[str, Any]]:
    _ = today
    sub = fetch_subscription_by_id(conn, subscription_id)
    if sub is None:
        return None

    settings = get_settings(conn)
    base_currency = str(settings["base_currency"])
    exchange_rates = dict(settings["exchange_rates"])
    billing_date_str = str(sub["next_billing_date"])

    converted_amount = max(
        0.0,
        round(
            convert_currency(
                float(sub["amount"]),
                str(sub["currency"]),
                base_currency,
                exchange_rates,
            ),
            2,
        ),
    )

    inserted = insert_payment_history(
        conn,
        subscription_id=sub["id"],
        subscription_uuid=sub.get("uuid") or None,
        subscription_name=sub["name"],
        category=sub["category"],
        color=sub["color"],
        icon=sub["icon"] or "layers",
        amount=sub["amount"],
        currency=sub["currency"],
        converted_amount=converted_amount,
        base_currency=base_currency,
        billing_date=billing_date_str,
        source="manual",
    )

    if inserted is not None:
        payment = inserted
        created = True
    else:
        existing_payment = get_payment_by_subscription_and_date(
            conn, sub["id"], billing_date_str
        )
        assert existing_payment is not None
        payment = existing_payment
        created = False

    next_date = _occurrence_at_step(
        date.fromisoformat(billing_date_str),
        str(sub["billing_cycle"]),
        1,
    )
    conn.execute(
        "UPDATE subscriptions SET next_billing_date = ?, updated_at = ?, updated_by = ? WHERE id = ?",
        (next_date.isoformat(), utc_now_iso(), get_local_device_id(conn), sub["id"]),
    )
    updated_sub = fetch_subscription_by_id(conn, sub["id"])
    assert updated_sub is not None

    return {
        "subscription": updated_sub,
        "payment": payment,
        "created": created,
    }
