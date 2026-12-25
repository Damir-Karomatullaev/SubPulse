from __future__ import annotations

import sqlite3
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, HTTPException, Query, status

from app.database import (
    create_currency,
    db_session,
    delete_currency,
    get_currency,
    get_local_device_id,
    get_settings,
    list_currencies,
    save_rates_metadata,
    update_currency,
    utc_now_iso,
)
from app.fx_rates import FxFetchError, fetch_latest_rates
from app.models import (
    CurrencyCreate,
    CurrencyListResponse,
    CurrencyRateLookupResponse,
    CurrencyResponse,
    CurrencyUpdate,
    RatesRefreshRequest,
    RatesRefreshResponse,
    validate_currency_code,
)

router = APIRouter(prefix="/currencies", tags=["currencies"])


def _normalize_code_or_422(code: str) -> str:
    try:
        return validate_currency_code(code)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc


@router.get("", response_model=CurrencyListResponse)
def get_currencies() -> CurrencyListResponse:
    with db_session() as conn:
        settings = get_settings(conn)
        items = list_currencies(conn)
    return CurrencyListResponse(
        items=items,
        base_currency=settings["base_currency"],
        rates_last_updated_at=settings["rates_last_updated_at"],
        rates_last_source=settings["rates_last_source"],
    )


@router.post("/refresh-rates", response_model=RatesRefreshResponse)
def refresh_rates(
    payload: Optional[RatesRefreshRequest] = Body(default=None),
) -> RatesRefreshResponse:
    override_manual = bool(payload.override_manual) if payload is not None else False

    with db_session() as conn:
        settings = get_settings(conn)
        base_currency = settings["base_currency"]

    try:
        source, fetched_rates = fetch_latest_rates(base_currency)
    except FxFetchError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    now = utc_now_iso()
    updated_codes: List[str] = []
    skipped_manual: List[str] = []
    missing_codes: List[str] = []

    with db_session() as conn:
        current_items = list_currencies(conn)
        for cur in current_items:
            code = cur["code"]
            if cur["is_base"]:
                continue
            if cur["is_manual"] and not override_manual:
                skipped_manual.append(code)
                continue
            new_rate = fetched_rates.get(code)
            if new_rate is None or new_rate <= 0:
                missing_codes.append(code)
                continue
            update_currency(
                conn,
                code,
                {"rate_to_base": round(float(new_rate), 6), "is_manual": False},
            )
            updated_codes.append(code)

        save_rates_metadata(conn, now, source)
        updated_list = list_currencies(conn)

    return RatesRefreshResponse(
        source=source,
        updated_at=now,
        base_currency=base_currency,
        updated=updated_codes,
        skipped_manual=skipped_manual,
        missing=missing_codes,
        currencies=updated_list,
    )


@router.get("/lookup/{code}", response_model=CurrencyRateLookupResponse)
def lookup_currency_rate(code: str) -> CurrencyRateLookupResponse:
    normalized = _normalize_code_or_422(code)
    with db_session() as conn:
        settings = get_settings(conn)
        base_currency = settings["base_currency"]

    if normalized == base_currency:
        return CurrencyRateLookupResponse(
            code=normalized,
            base_currency=base_currency,
            rate_to_base=1.0,
            source="base",
        )

    try:
        source, fetched_rates = fetch_latest_rates(base_currency, use_cache=True)
    except FxFetchError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    rate = fetched_rates.get(normalized)
    if rate is None or rate <= 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Курс для валюты '{normalized}' не найден в источнике '{source}'.",
        )

    return CurrencyRateLookupResponse(
        code=normalized,
        base_currency=base_currency,
        rate_to_base=round(float(rate), 6),
        source=source,
    )


@router.post("", response_model=CurrencyResponse, status_code=status.HTTP_201_CREATED)
def add_currency(payload: CurrencyCreate) -> Dict[str, Any]:
    with db_session() as conn:
        existing = get_currency(conn, payload.code)
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Валюта '{payload.code}' уже существует",
            )
        try:
            created = create_currency(
                conn,
                code=payload.code,
                name=payload.name,
                symbol=payload.symbol,
                rate_to_base=payload.rate_to_base,
                is_manual=payload.is_manual,
                sort_order=payload.sort_order,
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Валюта '{payload.code}' уже существует",
            ) from exc
    return created


@router.patch("/{code}", response_model=CurrencyResponse)
def patch_currency(code: str, payload: CurrencyUpdate) -> Dict[str, Any]:
    normalized = _normalize_code_or_422(code)
    updates = payload.model_dump(exclude_unset=True)

    with db_session() as conn:
        existing = get_currency(conn, normalized)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Валюта '{normalized}' не найдена",
            )

        if "rate_to_base" in updates:
            if existing["is_base"]:
                if abs(float(updates["rate_to_base"]) - 1.0) > 1e-9:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Нельзя изменить курс базовой валюты — он всегда равен 1.0",
                    )
                updates.pop("rate_to_base", None)
            elif "is_manual" not in updates:
                updates["is_manual"] = True

        updated = update_currency(conn, normalized, updates)
        assert updated is not None
    return updated


@router.delete("/{code}")
def remove_currency(
    code: str,
    rebind_templates: bool = Query(
        default=False,
        description="Перепривязать шаблоны с этой валютой на базовую валюту перед удалением",
    ),
) -> Dict[str, Any]:
    normalized = _normalize_code_or_422(code)
    rebound_count = 0
    rebound_to: Optional[str] = None
    with db_session() as conn:
        existing = get_currency(conn, normalized)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Валюта '{normalized}' не найдена",
            )
        if existing["is_base"]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Нельзя удалить базовую валюту '{normalized}'. "
                    "Сначала выберите другую базовую валюту в настройках."
                ),
            )
        if existing["subscriptions_count"] > 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Нельзя удалить валюту '{normalized}': "
                    f"она используется в подписках ({existing['subscriptions_count']})."
                ),
            )
        if existing["templates_count"] > 0:
            if not rebind_templates:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Нельзя удалить валюту '{normalized}': "
                        f"она используется в шаблонах ({existing['templates_count']})."
                    ),
                )
            settings = get_settings(conn)
            base_currency = str(settings["base_currency"])
            cur = conn.execute(
                "UPDATE templates SET currency = ?, updated_at = ?, updated_by = ? WHERE UPPER(currency) = ? AND deleted_at IS NULL",
                (base_currency, utc_now_iso(), get_local_device_id(conn), normalized),
            )
            rebound_count = int(cur.rowcount or 0)
            rebound_to = base_currency
        delete_currency(conn, normalized)
    return {
        "deleted": True,
        "code": normalized,
        "rebound_templates": rebound_count,
        "rebound_to": rebound_to,
    }
