from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, HTTPException, status

from app.database import (
    create_template,
    db_session,
    delete_template,
    get_currency_codes,
    get_template_by_id,
    list_templates,
    update_template,
)
from app.models import (
    DeleteResponse,
    TemplateCreate,
    TemplateListResponse,
    TemplateResponse,
    TemplateUpdate,
)

router = APIRouter(prefix="/templates", tags=["templates"])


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


@router.get("", response_model=TemplateListResponse)
def get_templates() -> TemplateListResponse:
    with db_session() as conn:
        items = list_templates(conn)
    return TemplateListResponse(items=items, total=len(items))


@router.post("", response_model=TemplateResponse, status_code=status.HTTP_201_CREATED)
def add_template(payload: TemplateCreate) -> Dict[str, Any]:
    with db_session() as conn:
        _ensure_currency_exists(conn, payload.currency)
        return create_template(conn, payload.model_dump())


@router.patch("/{template_id}", response_model=TemplateResponse)
def patch_template(template_id: int, payload: TemplateUpdate) -> Dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    with db_session() as conn:
        existing = get_template_by_id(conn, template_id)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Шаблон не найден",
            )
        if "currency" in updates:
            _ensure_currency_exists(conn, updates["currency"])
        updated = update_template(conn, template_id, updates)
        assert updated is not None
        return updated


@router.delete("/{template_id}", response_model=DeleteResponse)
def remove_template(template_id: int) -> DeleteResponse:
    with db_session() as conn:
        deleted = delete_template(conn, template_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Шаблон не найден",
        )
    return DeleteResponse(deleted=True, id=template_id)
