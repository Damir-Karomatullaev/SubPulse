from __future__ import annotations

from typing import Any, Callable, Dict, List, Literal, Optional

from fastapi import APIRouter, File, HTTPException, Query, UploadFile, status
from fastapi.responses import Response

from app.analytics import enrich_subscription
from app.csv_utils import (
    export_subscriptions_csv,
    generate_template_csv,
    parse_and_validate_csv,
)
from app.database import (
    db_session,
    fetch_all_subscriptions,
    fetch_subscription_by_id,
    get_currency_codes,
    get_local_device_id,
    get_settings,
    new_uuid,
    soft_delete_subscription,
    utc_now_iso,
)
from app.models import (
    CsvImportResponse,
    DeleteResponse,
    MarkPaidResponse,
    SubscriptionCreate,
    SubscriptionListResponse,
    SubscriptionResponse,
    SubscriptionUpdate,
)
from app.rollover import mark_subscription_paid, run_auto_rollover

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])

StatusFilter = Literal["all", "active", "paused"]
SortDir = Literal["asc", "desc"]
SortBy = Literal[
    "next_billing_date",
    "amount",
    "amount_in_base",
    "monthly_equivalent",
    "yearly_equivalent",
    "name",
    "category",
    "status",
    "created_at",
    "days_until_billing",
]

_SORT_KEY_MAP: Dict[str, Callable[[Dict[str, Any]], Any]] = {
    "next_billing_date": lambda x: (x["next_billing_date"], x["name"].lower()),
    "amount": lambda x: (x["amount"], x["name"].lower()),
    "amount_in_base": lambda x: (x["amount_in_base"], x["name"].lower()),
    "monthly_equivalent": lambda x: (x["monthly_equivalent"], x["name"].lower()),
    "yearly_equivalent": lambda x: (x["yearly_equivalent"], x["name"].lower()),
    "name": lambda x: x["name"].lower(),
    "category": lambda x: (x["category"].lower(), x["name"].lower()),
    "status": lambda x: (x["status"], x["next_billing_date"]),
    "created_at": lambda x: (x["created_at"], x["id"]),
    "days_until_billing": lambda x: (x["days_until_billing"], x["name"].lower()),
}


def _insert_subscription(conn: Any, payload: SubscriptionCreate) -> Dict[str, Any]:
    now = utc_now_iso()
    device_id = get_local_device_id(conn)
    cursor = conn.execute(
        """
        INSERT INTO subscriptions (
            uuid, name, category, amount, currency, billing_cycle,
            next_billing_date, status, payment_method, color,
            icon, url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        (
            new_uuid(),
            payload.name,
            payload.category,
            payload.amount,
            payload.currency,
            payload.billing_cycle,
            payload.next_billing_date,
            payload.status,
            payload.payment_method,
            payload.color,
            payload.icon,
            payload.url,
            payload.notes,
            1 if payload.auto_renew else 0,
            now,
            now,
            device_id,
        ),
    )
    created = fetch_subscription_by_id(conn, int(cursor.lastrowid))
    if created is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Не удалось сохранить подписку",
        )
    return created


# IMPORTANT: Static CSV routes MUST be declared before /{subscription_id}.
@router.get("/export/csv")
def export_csv() -> Response:
    with db_session() as conn:
        items = fetch_all_subscriptions(conn)
    csv_text = export_subscriptions_csv(items)
    return Response(
        content=csv_text.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="subpulse_subscriptions.csv"'
        },
    )


@router.get("/export/template")
def export_csv_template() -> Response:
    csv_text = generate_template_csv()
    return Response(
        content=csv_text.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="subpulse_template.csv"'
        },
    )


def _ensure_currency_exists(conn: Any, code: str) -> None:
    allowed = get_currency_codes(conn)
    if code not in allowed:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Валюта '{code}' не найдена в справочнике. "
                f"Доступные валюты: {', '.join(allowed)}"
            ),
        )


@router.post("/import/csv", response_model=CsvImportResponse)
async def import_csv(file: UploadFile = File(...)) -> CsvImportResponse:
    content = await file.read()

    imported_items: List[Dict[str, Any]] = []
    with db_session() as conn:
        allowed_codes = set(get_currency_codes(conn))
        valid_payloads, skipped, errors = parse_and_validate_csv(
            content, allowed_currencies=allowed_codes
        )
        if valid_payloads:
            settings = get_settings(conn)
            for payload in valid_payloads:
                created = _insert_subscription(conn, payload)
                imported_items.append(
                    enrich_subscription(
                        created,
                        settings["base_currency"],
                        settings["exchange_rates"],
                    )
                )

    return CsvImportResponse(
        imported=len(imported_items),
        skipped=skipped,
        errors=errors,
        items=imported_items,
    )


@router.get("", response_model=SubscriptionListResponse)
def list_subscriptions(
    search: str = Query(default="", max_length=200),
    status_filter: StatusFilter = Query(default="all", alias="status"),
    category: str = Query(default="", max_length=64),
    currency: str = Query(default="", max_length=10),
    sort_by: SortBy = Query(default="next_billing_date"),
    sort_dir: SortDir = Query(default="asc"),
) -> SubscriptionListResponse:
    normalized_currency = currency.strip().upper()

    with db_session() as conn:
        run_auto_rollover(conn)
        if normalized_currency:
            _ensure_currency_exists(conn, normalized_currency)
        settings = get_settings(conn)
        raw_items = fetch_all_subscriptions(conn)

    enriched = [
        enrich_subscription(
            item, settings["base_currency"], settings["exchange_rates"]
        )
        for item in raw_items
    ]

    if status_filter != "all":
        enriched = [item for item in enriched if item["status"] == status_filter]

    cat_filter = category.strip()
    if cat_filter:
        enriched = [item for item in enriched if item["category"] == cat_filter]

    if normalized_currency:
        enriched = [
            item for item in enriched if item["currency"] == normalized_currency
        ]

    search_term = search.strip().lower()
    if search_term:
        enriched = [
            item
            for item in enriched
            if search_term in item["name"].lower()
            or search_term in item["category"].lower()
            or search_term in item["notes"].lower()
            or search_term in item["payment_method"].lower()
        ]

    key_fn = _SORT_KEY_MAP.get(sort_by, _SORT_KEY_MAP["next_billing_date"])
    enriched.sort(key=key_fn, reverse=(sort_dir == "desc"))

    return SubscriptionListResponse(
        items=enriched,
        total=len(enriched),
        base_currency=settings["base_currency"],
    )


@router.post(
    "", response_model=SubscriptionResponse, status_code=status.HTTP_201_CREATED
)
def create_subscription(payload: SubscriptionCreate) -> Dict[str, Any]:
    with db_session() as conn:
        _ensure_currency_exists(conn, payload.currency)
        settings = get_settings(conn)
        created = _insert_subscription(conn, payload)
    return enrich_subscription(
        created, settings["base_currency"], settings["exchange_rates"]
    )


@router.get("/{subscription_id}", response_model=SubscriptionResponse)
def get_subscription(subscription_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        settings = get_settings(conn)
        item = fetch_subscription_by_id(conn, subscription_id)
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Подписка не найдена",
        )
    return enrich_subscription(
        item, settings["base_currency"], settings["exchange_rates"]
    )


@router.patch("/{subscription_id}", response_model=SubscriptionResponse)
def update_subscription(
    subscription_id: int, payload: SubscriptionUpdate
) -> Dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)

    with db_session() as conn:
        existing = fetch_subscription_by_id(conn, subscription_id)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Подписка не найдена",
            )
        settings = get_settings(conn)

        if "currency" in updates:
            _ensure_currency_exists(conn, updates["currency"])

        if updates:
            columns: List[str] = []
            values: List[Any] = []
            for key, value in updates.items():
                if key == "auto_renew":
                    columns.append(f"{key} = ?")
                    values.append(1 if value else 0)
                else:
                    columns.append(f"{key} = ?")
                    values.append(value)
            columns.append("updated_at = ?")
            values.append(utc_now_iso())
            columns.append("updated_by = ?")
            values.append(get_local_device_id(conn))
            values.append(subscription_id)

            conn.execute(
                f"UPDATE subscriptions SET {', '.join(columns)} WHERE id = ? AND deleted_at IS NULL",
                tuple(values),
            )
            updated = fetch_subscription_by_id(conn, subscription_id)
        else:
            updated = existing

    return enrich_subscription(
        updated, settings["base_currency"], settings["exchange_rates"]
    )


@router.delete("/{subscription_id}", response_model=DeleteResponse)
def delete_subscription(subscription_id: int) -> DeleteResponse:
    with db_session() as conn:
        deleted = soft_delete_subscription(conn, subscription_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Подписка не найдена",
        )
    return DeleteResponse(deleted=True, id=subscription_id)


@router.post(
    "/{subscription_id}/toggle-status", response_model=SubscriptionResponse
)
def toggle_subscription_status(subscription_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        existing = fetch_subscription_by_id(conn, subscription_id)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Подписка не найдена",
            )
        new_status = "paused" if existing["status"] == "active" else "active"
        conn.execute(
            "UPDATE subscriptions SET status = ?, updated_at = ?, updated_by = ? WHERE id = ? AND deleted_at IS NULL",
            (new_status, utc_now_iso(), get_local_device_id(conn), subscription_id),
        )
        updated = fetch_subscription_by_id(conn, subscription_id)
        settings = get_settings(conn)

    return enrich_subscription(
        updated, settings["base_currency"], settings["exchange_rates"]
    )


@router.post("/{subscription_id}/mark-paid", response_model=MarkPaidResponse)
def mark_paid(subscription_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        result = mark_subscription_paid(conn, subscription_id)
        if result is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Подписка не найдена",
            )
        settings = get_settings(conn)

    return {
        "subscription": enrich_subscription(
            result["subscription"],
            settings["base_currency"],
            settings["exchange_rates"],
        ),
        "payment": result["payment"],
        "created": result["created"],
    }
