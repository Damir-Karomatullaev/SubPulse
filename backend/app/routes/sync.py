from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Header, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.database import db_session
from app.sync import (
    DEFAULT_SESSION_TTL_SECONDS,
    SyncAuthError,
    SyncCryptoError,
    export_snapshot_file,
    get_sync_state,
    import_snapshot_file,
    sync_session_manager,
)

router = APIRouter(prefix="/sync", tags=["sync"])


class SyncSessionStartRequest(BaseModel):
    ttl_seconds: int = Field(default=DEFAULT_SESSION_TTL_SECONDS, ge=30, le=900)
    start_listener: bool = True


class SyncExportFileRequest(BaseModel):
    passphrase: str = Field(default="", max_length=200)


class SyncImportFileRequest(BaseModel):
    snapshot: Dict[str, Any]
    passphrase: str = Field(default="", max_length=200)


@router.get("/status")
def sync_status() -> Dict[str, Any]:
    with db_session() as conn:
        state = get_sync_state(conn)
    return {
        **state,
        "session": sync_session_manager.public_status(),
    }


@router.post("/session/start")
def start_sync_session(
    payload: Optional[SyncSessionStartRequest] = Body(default=None),
) -> Dict[str, Any]:
    req = payload or SyncSessionStartRequest()
    return sync_session_manager.start_session(
        ttl_seconds=req.ttl_seconds,
        start_listener=req.start_listener,
    )


@router.post("/session/stop")
def stop_sync_session() -> Dict[str, Any]:
    return sync_session_manager.stop_session()


@router.post("/exchange")
def sync_exchange(
    envelope: Dict[str, Any],
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    try:
        return sync_session_manager.handle_encrypted_exchange(token, envelope)
    except SyncAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)
        ) from exc
    except SyncCryptoError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc


@router.post("/export-file")
def export_sync_file(
    payload: Optional[SyncExportFileRequest] = Body(default=None),
) -> JSONResponse:
    passphrase = payload.passphrase if payload is not None else ""
    with db_session() as conn:
        snapshot = export_snapshot_file(conn, passphrase=passphrase)
    return JSONResponse(
        content=snapshot,
        headers={
            "Content-Disposition": 'attachment; filename="subpulse-backup.subpulse-sync"'
        },
    )


@router.post("/import-file")
def import_sync_file(payload: SyncImportFileRequest) -> Dict[str, Any]:
    try:
        with db_session() as conn:
            stats = import_snapshot_file(
                conn, payload.snapshot, passphrase=payload.passphrase
            )
            state = get_sync_state(conn)
    except SyncCryptoError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
    return {"ok": True, "stats": stats, "state": state}
