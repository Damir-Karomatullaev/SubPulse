from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, HTTPException, status

from app.database import db_session, get_currency_codes, get_settings, save_settings
from app.models import SettingsResponse, SettingsUpdate

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("", response_model=SettingsResponse)
def read_settings() -> Dict[str, Any]:
    with db_session() as conn:
        return get_settings(conn)


@router.patch("", response_model=SettingsResponse)
def update_settings(payload: SettingsUpdate) -> Dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    with db_session() as conn:
        allowed = get_currency_codes(conn)
        allowed_set = set(allowed)

        if "base_currency" in updates and updates["base_currency"] not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    f"Базовая валюта '{updates['base_currency']}' не найдена в справочнике. "
                    f"Доступные валюты: {', '.join(allowed)}"
                ),
            )

        if "exchange_rates" in updates and isinstance(updates["exchange_rates"], dict):
            unknown = [
                code
                for code in updates["exchange_rates"].keys()
                if code.strip().upper() not in allowed_set
            ]
            if unknown:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=(
                        f"Неизвестные валюты в курсах: {', '.join(unknown)}. "
                        f"Доступные валюты: {', '.join(allowed)}"
                    ),
                )

        return save_settings(conn, updates)
