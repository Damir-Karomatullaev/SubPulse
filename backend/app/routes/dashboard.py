from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter

from app.analytics import build_dashboard_summary
from app.database import (
    db_session,
    fetch_all_subscriptions,
    get_dashboard_layout,
    get_settings,
    reset_dashboard_layout,
    save_dashboard_layout,
)
from app.models import (
    DashboardLayoutResponse,
    DashboardLayoutUpdate,
    DashboardSummary,
)
from app.rollover import run_auto_rollover

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummary)
def get_dashboard_summary() -> Dict[str, Any]:
    with db_session() as conn:
        run_auto_rollover(conn)
        settings = get_settings(conn)
        subscriptions = fetch_all_subscriptions(conn)
    return build_dashboard_summary(subscriptions, settings)


@router.get("/layout", response_model=DashboardLayoutResponse)
def read_dashboard_layout() -> Dict[str, Any]:
    with db_session() as conn:
        return get_dashboard_layout(conn)


@router.put("/layout", response_model=DashboardLayoutResponse)
def update_dashboard_layout(payload: DashboardLayoutUpdate) -> Dict[str, Any]:
    widgets = [w.model_dump() for w in payload.widgets]
    with db_session() as conn:
        return save_dashboard_layout(conn, widgets)


@router.post("/layout/reset", response_model=DashboardLayoutResponse)
def restore_default_dashboard_layout() -> Dict[str, Any]:
    with db_session() as conn:
        return reset_dashboard_layout(conn)
