from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Header, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.database import db_session
from app.sync import (
    DEFAULT_SESSION_TTL_SECONDS,
    SyncAuthError,
    SyncCryptoError,
    SyncRateLimitError,
    delete_paired_device,
    export_snapshot_file,
    get_sync_state,
    import_snapshot_file,
    list_paired_devices,
    sync_session_manager,
)

router = APIRouter(prefix="/sync", tags=["sync"])


class SyncSessionStartRequest(BaseModel):
    ttl_seconds: int = Field(default=DEFAULT_SESSION_TTL_SECONDS, ge=30, le=900)
    start_listener: bool = True
    mode: str = Field(default="pair", pattern="^(pair|session)$")


class SyncSettingsUpdateRequest(BaseModel):
    auto_sync_enabled: bool


class SyncExportFileRequest(BaseModel):
    passphrase: str = Field(default="", max_length=200)


class SyncImportFileRequest(BaseModel):
    snapshot: Dict[str, Any]
    passphrase: str = Field(default="", max_length=200)


@router.get("/status")
def sync_status() -> Dict[str, Any]:
    with db_session() as conn:
        state = get_sync_state(conn)
        paired = list_paired_devices(conn)
    return {
        **state,
        "paired_devices": paired,
        "session": sync_session_manager.public_status(),
    }


@router.patch("/settings")
def update_sync_settings(payload: SyncSettingsUpdateRequest) -> Dict[str, Any]:
    state = sync_session_manager.set_auto_sync(payload.auto_sync_enabled, start_listener=True)
    with db_session() as conn:
        paired = list_paired_devices(conn)
    return {
        **state,
        "paired_devices": paired,
        "session": sync_session_manager.public_status(),
    }


@router.get("/paired-devices")
def get_paired_devices() -> Dict[str, Any]:
    with db_session() as conn:
        items = list_paired_devices(conn)
    return {"items": items, "total": len(items)}


@router.delete("/paired-devices/{device_id}")
def unpair_device(device_id: str) -> Dict[str, Any]:
    with db_session() as conn:
        deleted = delete_paired_device(conn, device_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Привязанное устройство не найдено",
        )
    return {"deleted": True, "device_id": device_id}


@router.post("/session/start")
def start_sync_session(
    payload: Optional[SyncSessionStartRequest] = Body(default=None),
) -> Dict[str, Any]:
    req = payload or SyncSessionStartRequest()
    return sync_session_manager.start_session(
        ttl_seconds=req.ttl_seconds,
        start_listener=req.start_listener,
        mode=req.mode,
    )


@router.post("/pair/start")
def start_pair_session(
    payload: Optional[SyncSessionStartRequest] = Body(default=None),
) -> Dict[str, Any]:
    req = payload or SyncSessionStartRequest()
    return sync_session_manager.start_session(
        ttl_seconds=req.ttl_seconds,
        start_listener=req.start_listener,
        mode="pair",
    )


class SyncPairInitRequest(BaseModel):
    pair_code: str = Field(..., min_length=6, max_length=12)
    client_pub: str = Field(..., min_length=20, max_length=256)


@router.post("/pair/init")
def init_pair_session(payload: SyncPairInitRequest) -> Dict[str, Any]:
    try:
        return sync_session_manager.handle_pair_init(
            payload.pair_code, payload.client_pub
        )
    except SyncRateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)
        ) from exc
    except SyncAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)
        ) from exc
    except SyncCryptoError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc


@router.post("/pair/complete")
def complete_pair_session(
    envelope: Dict[str, Any],
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    client_ip = request.client.host if request.client else ""
    try:
        return sync_session_manager.handle_pair_complete(token, envelope, client_ip=client_ip)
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


@router.post("/session/stop")
def stop_sync_session() -> Dict[str, Any]:
    return sync_session_manager.stop_session(stop_persistent=False)


@router.post("/exchange")
def sync_exchange(
    envelope: Dict[str, Any],
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_device_id: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    client_ip = request.client.host if request.client else ""
    try:
        return sync_session_manager.handle_encrypted_exchange(
            token, envelope, device_id=x_device_id, client_ip=client_ip
        )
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
