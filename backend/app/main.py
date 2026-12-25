from __future__ import annotations

import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncGenerator, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.database import count_subscriptions, db_session, init_db
from app.models import DemoResetResponse, HealthResponse
from app.rollover import run_auto_rollover
from app.sync import sync_session_manager
from app.routes import (
    currencies,
    dashboard,
    payments,
    settings,
    subscriptions,
    sync,
    templates,
)
from app.seed import reset_demo_data, seed_if_empty, seed_templates_if_empty


def resolve_static_dir() -> Optional[Path]:
    env_dir = os.environ.get("SUBPULSE_STATIC_DIR", "").strip()
    if env_dir:
        candidate = Path(env_dir)
        if candidate.is_dir() and (candidate / "index.html").is_file():
            return candidate
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidate = Path(meipass) / "frontend_dist"
            if candidate.is_dir() and (candidate / "index.html").is_file():
                return candidate
    if os.environ.get("SUBPULSE_SERVE_STATIC") == "1":
        candidate = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
        if candidate.is_dir() and (candidate / "index.html").is_file():
            return candidate
    return None


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    init_db()
    with db_session() as conn:
        seed_if_empty(conn)
        seed_templates_if_empty(conn)
        run_auto_rollover(conn)
    # Start persistent LAN sync listener if user enabled Auto-Sync on Mac
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        try:
            sync_session_manager.sync_listener_with_db()
        except Exception:
            pass
    yield
    sync_session_manager.stop_session(stop_persistent=True)


app = FastAPI(
    title="SubPulse API",
    description="API для учёта и аналитики регулярных подписок SubPulse",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health", response_model=HealthResponse, tags=["system"])
def health_check() -> HealthResponse:
    with db_session() as conn:
        count = count_subscriptions(conn)
    return HealthResponse(status="ok", db="connected", subscriptions_count=count)


@app.post("/api/demo/reset", response_model=DemoResetResponse, tags=["system"])
def demo_reset() -> DemoResetResponse:
    with db_session() as conn:
        count = reset_demo_data(conn)
    return DemoResetResponse(reset=True, subscriptions_count=count)


app.include_router(subscriptions.router, prefix="/api")
app.include_router(dashboard.router, prefix="/api")
app.include_router(payments.router, prefix="/api")
app.include_router(settings.router, prefix="/api")
app.include_router(currencies.router, prefix="/api")
app.include_router(templates.router, prefix="/api")
app.include_router(sync.router, prefix="/api")

_static_dir = resolve_static_dir()
if _static_dir is not None:
    _static_root = _static_dir.resolve()
    _assets_dir = _static_root / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/", include_in_schema=False)
    def serve_index() -> FileResponse:
        return FileResponse(str(_static_root / "index.html"))

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Endpoint not found")
        candidate = (_static_root / full_path).resolve()
        try:
            candidate.relative_to(_static_root)
        except ValueError:
            raise HTTPException(status_code=404, detail="Not found")
        if candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(_static_root / "index.html"))
