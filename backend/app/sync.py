from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import os
import secrets
import socket
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

from app.database import (
    _sync_settings_exchange_rates_snapshot,
    db_session,
    get_local_device_id,
    new_uuid,
    parse_iso_ms,
    row_to_payment_history_dict,
    row_to_subscription_dict,
    row_to_template_dict,
    utc_now_iso,
)

SYNC_SCHEMA_VERSION = 1
SYNC_SNAPSHOT_FORMAT = "subpulse-sync"
DEFAULT_SESSION_TTL_SECONDS = 300
DEFAULT_AUTO_SYNC_PORT = 47821
DEFAULT_PAIR_MAX_ATTEMPTS = 5
PAIR_HKDF_INFO = b"subpulse-pair-v2"
TOMBSTONE_GC_DAYS = 90
_PBKDF2_ITERATIONS = 200_000


class SyncCryptoError(ValueError):
    """Raised when encrypted sync payload cannot be decrypted or validated."""


class SyncAuthError(PermissionError):
    """Raised when a sync session token is missing, invalid, or expired."""


class SyncRateLimitError(PermissionError):
    """Raised when too many invalid pairing code attempts occur."""


def normalize_pair_code(raw: str) -> str:
    return "".join(ch for ch in str(raw or "") if ch.isdigit())


def format_pair_code(code: str) -> str:
    digits = normalize_pair_code(code)
    if len(digits) == 6:
        return f"{digits[:3]}-{digits[3:]}"
    return digits


def generate_ecdh_p256_keypair() -> Tuple[ec.EllipticCurvePrivateKey, str]:
    priv = ec.generate_private_key(ec.SECP256R1())
    pub_raw = priv.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    return priv, _b64u_encode(pub_raw)


def derive_ecdh_pairing_key(
    mac_priv: ec.EllipticCurvePrivateKey,
    client_pub_b64u: str,
    pair_code: str,
) -> bytes:
    try:
        client_raw = _b64u_decode(client_pub_b64u)
        client_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), client_raw)
        shared = mac_priv.exchange(ec.ECDH(), client_pub)
    except Exception as exc:
        raise SyncCryptoError("Некорректный открытый ключ ECDH P-256") from exc
    salt = normalize_pair_code(pair_code).encode("utf-8")
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        info=PAIR_HKDF_INFO,
    ).derive(shared)


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(encoded: str) -> bytes:
    cleaned = encoded.strip()
    padding = "=" * (-len(cleaned) % 4)
    return base64.urlsafe_b64decode((cleaned + padding).encode("ascii"))


def hash_device_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _derive_key_from_passphrase(passphrase: str, salt: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=_PBKDF2_ITERATIONS,
    )
    return kdf.derive(passphrase.encode("utf-8"))


def encrypt_json_envelope(data: Dict[str, Any], key_bytes: bytes) -> Dict[str, Any]:
    if len(key_bytes) != 32:
        raise SyncCryptoError("AES-256-GCM key must be 32 bytes")
    nonce = os.urandom(12)
    plaintext = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ciphertext = AESGCM(key_bytes).encrypt(nonce, plaintext, None)
    return {
        "v": SYNC_SCHEMA_VERSION,
        "alg": "AES-256-GCM",
        "nonce": _b64u_encode(nonce),
        "ciphertext": _b64u_encode(ciphertext),
    }


def decrypt_json_envelope(envelope: Dict[str, Any], key_bytes: bytes) -> Dict[str, Any]:
    if not isinstance(envelope, dict):
        raise SyncCryptoError("Invalid encrypted envelope")
    if len(key_bytes) != 32:
        raise SyncCryptoError("AES-256-GCM key must be 32 bytes")
    try:
        nonce = _b64u_decode(str(envelope["nonce"]))
        ciphertext = _b64u_decode(str(envelope["ciphertext"]))
        plaintext = AESGCM(key_bytes).decrypt(nonce, ciphertext, None)
        parsed = json.loads(plaintext.decode("utf-8"))
    except Exception as exc:
        raise SyncCryptoError("Не удалось расшифровать пакет синхронизации") from exc
    if not isinstance(parsed, dict):
        raise SyncCryptoError("Расшифрованные данные имеют неверный формат")
    return parsed


def _lww_key(
    updated_at: Optional[str],
    deleted_at: Optional[str],
    updated_by: Optional[str],
) -> Tuple[int, int, str]:
    upd_ms = parse_iso_ms(updated_at)
    del_ms = parse_iso_ms(deleted_at)
    is_deleted = 1 if deleted_at and del_ms >= upd_ms else 0
    eff_ms = max(upd_ms, del_ms)
    return (eff_ms, is_deleted, str(updated_by or ""))


def get_sync_state(conn: sqlite3.Connection) -> Dict[str, Any]:
    device_id = get_local_device_id(conn)
    row = conn.execute("SELECT * FROM sync_state WHERE id = 1").fetchone()
    if row is None:
        return {
            "device_id": device_id,
            "device_name": "Mac",
            "last_sync_at": "",
            "last_peer_id": "",
            "last_peer_name": "",
            "schema_version": SYNC_SCHEMA_VERSION,
            "auto_sync_enabled": False,
            "auto_sync_port": DEFAULT_AUTO_SYNC_PORT,
        }
    keys = row.keys()
    return {
        "device_id": str(row["device_id"]),
        "device_name": str(row["device_name"] or "Mac"),
        "last_sync_at": str(row["last_sync_at"] or ""),
        "last_peer_id": str(row["last_peer_id"] or ""),
        "last_peer_name": str(row["last_peer_name"] or ""),
        "schema_version": int(row["schema_version"] or SYNC_SCHEMA_VERSION),
        "auto_sync_enabled": bool(row["auto_sync_enabled"]) if "auto_sync_enabled" in keys else False,
        "auto_sync_port": int(row["auto_sync_port"] or 0) if "auto_sync_port" in keys else 0,
    }


def list_paired_devices(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT device_id, device_name, paired_at, last_sync_at, last_ip FROM paired_devices ORDER BY paired_at DESC"
    ).fetchall()
    return [
        {
            "device_id": str(r["device_id"]),
            "device_name": str(r["device_name"] or "Android"),
            "paired_at": str(r["paired_at"]),
            "last_sync_at": str(r["last_sync_at"] or ""),
            "last_ip": str(r["last_ip"] or ""),
        }
        for r in rows
    ]


def save_paired_device(
    conn: sqlite3.Connection,
    device_id: str,
    device_name: str,
    token_hash: str,
    aes_key_b64u: str,
    client_ip: str = "",
) -> Dict[str, Any]:
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO paired_devices (device_id, device_name, token_hash, aes_key, paired_at, last_sync_at, last_ip)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
            device_name = excluded.device_name,
            token_hash = excluded.token_hash,
            aes_key = excluded.aes_key,
            paired_at = excluded.paired_at,
            last_sync_at = excluded.last_sync_at,
            last_ip = excluded.last_ip
        """,
        (device_id, device_name or "Android", token_hash, aes_key_b64u, now, now, client_ip),
    )
    return {
        "device_id": device_id,
        "device_name": device_name or "Android",
        "paired_at": now,
        "last_sync_at": now,
        "last_ip": client_ip,
    }


def _get_paired_device_secret(
    conn: sqlite3.Connection, device_id: str
) -> Optional[Dict[str, str]]:
    row = conn.execute(
        "SELECT device_id, device_name, token_hash, aes_key FROM paired_devices WHERE device_id = ?",
        (device_id,),
    ).fetchone()
    if row is None:
        return None
    return {
        "device_id": str(row["device_id"]),
        "device_name": str(row["device_name"] or "Android"),
        "token_hash": str(row["token_hash"]),
        "aes_key": str(row["aes_key"]),
    }


def delete_paired_device(conn: sqlite3.Connection, device_id: str) -> bool:
    cursor = conn.execute(
        "DELETE FROM paired_devices WHERE device_id = ?", (device_id,)
    )
    return cursor.rowcount > 0


def set_auto_sync_enabled_db(
    conn: sqlite3.Connection, enabled: bool, port: Optional[int] = None
) -> Dict[str, Any]:
    get_local_device_id(conn)
    if port is not None:
        conn.execute(
            "UPDATE sync_state SET auto_sync_enabled = ?, auto_sync_port = ? WHERE id = 1",
            (1 if enabled else 0, int(port)),
        )
    else:
        conn.execute(
            "UPDATE sync_state SET auto_sync_enabled = ? WHERE id = 1",
            (1 if enabled else 0,),
        )
    return get_sync_state(conn)


def _update_sync_peer_metadata(
    conn: sqlite3.Connection,
    peer_id: str,
    peer_name: str,
    synced_at: str,
    client_ip: str = "",
) -> None:
    get_local_device_id(conn)
    conn.execute(
        """
        UPDATE sync_state
        SET last_sync_at = ?, last_peer_id = ?, last_peer_name = ?
        WHERE id = 1
        """,
        (synced_at, str(peer_id or ""), str(peer_name or "")),
    )
    if peer_id:
        conn.execute(
            """
            UPDATE paired_devices
            SET last_sync_at = ?, last_ip = CASE WHEN ? != '' THEN ? ELSE last_ip END
            WHERE device_id = ?
            """,
            (synced_at, client_ip, client_ip, peer_id),
        )


def export_bundle(conn: sqlite3.Connection) -> Dict[str, Any]:
    state = get_sync_state(conn)
    device_id = state["device_id"]
    now = utc_now_iso()

    settings_row = conn.execute("SELECT * FROM settings WHERE id = 1").fetchone()
    base_currency = (
        str(settings_row["base_currency"]).strip().upper()
        if settings_row and settings_row["base_currency"]
        else "RUB"
    )
    settings_payload: Dict[str, Any] = {
        "base_currency": base_currency,
        "monthly_budget": round(float(settings_row["monthly_budget"]), 2) if settings_row else 15000.0,
        "budget_updated_at": str(settings_row["budget_updated_at"] or "") if settings_row else "",
        "budget_updated_by": str(settings_row["budget_updated_by"] or device_id) if settings_row else device_id,
        "rates_last_updated_at": str(settings_row["rates_last_updated_at"] or "") if settings_row else "",
        "rates_last_source": str(settings_row["rates_last_source"] or "manual") if settings_row else "manual",
        "rates_meta_updated_at": str(settings_row["rates_meta_updated_at"] or "") if settings_row else "",
        "rates_meta_updated_by": str(settings_row["rates_meta_updated_by"] or device_id) if settings_row else device_id,
        "dashboard_layout_json": str(settings_row["dashboard_layout_json"] or "") if settings_row else "",
        "layout_updated_at": str(settings_row["layout_updated_at"] or "") if settings_row else "",
        "layout_updated_by": str(settings_row["layout_updated_by"] or device_id) if settings_row else device_id,
        "rates_base_currency": base_currency,
    }

    currencies = [
        {
            "code": str(r["code"]).upper(),
            "name": str(r["name"]),
            "symbol": str(r["symbol"]),
            "rate_to_base": round(float(r["rate_to_base"]), 6),
            "is_manual": bool(r["is_manual"]),
            "sort_order": int(r["sort_order"]),
            "created_at": str(r["created_at"]),
            "updated_at": str(r["updated_at"]),
            "updated_by": str(r["updated_by"] or device_id),
            "deleted_at": str(r["deleted_at"]) if r["deleted_at"] else None,
        }
        for r in conn.execute("SELECT * FROM currencies ORDER BY sort_order ASC, code ASC").fetchall()
    ]

    templates = []
    for r in conn.execute("SELECT * FROM templates ORDER BY id ASC").fetchall():
        d = row_to_template_dict(r)
        templates.append(
            {
                "uuid": d["uuid"],
                "name": d["name"],
                "category": d["category"],
                "amount": d["amount"],
                "currency": d["currency"],
                "billing_cycle": d["billing_cycle"],
                "color": d["color"],
                "icon": d["icon"],
                "payment_method": d["payment_method"],
                "url": d["url"],
                "notes": d["notes"],
                "sort_order": d["sort_order"],
                "created_at": d["created_at"],
                "updated_at": d["updated_at"],
                "updated_by": d["updated_by"] or device_id,
                "deleted_at": d["deleted_at"],
            }
        )

    subscriptions = []
    for r in conn.execute("SELECT * FROM subscriptions ORDER BY id ASC").fetchall():
        d = row_to_subscription_dict(r)
        subscriptions.append(
            {
                "uuid": d["uuid"],
                "name": d["name"],
                "category": d["category"],
                "amount": d["amount"],
                "currency": d["currency"],
                "billing_cycle": d["billing_cycle"],
                "next_billing_date": d["next_billing_date"],
                "status": d["status"],
                "payment_method": d["payment_method"],
                "color": d["color"],
                "icon": d["icon"],
                "url": d["url"],
                "notes": d["notes"],
                "auto_renew": d["auto_renew"],
                "created_at": d["created_at"],
                "updated_at": d["updated_at"],
                "updated_by": d["updated_by"] or device_id,
                "deleted_at": d["deleted_at"],
            }
        )

    payment_history = []
    for r in conn.execute("SELECT * FROM payment_history ORDER BY id ASC").fetchall():
        d = row_to_payment_history_dict(r)
        payment_history.append(
            {
                "uuid": d["uuid"],
                "subscription_uuid": d["subscription_uuid"],
                "subscription_name": d["subscription_name"],
                "category": d["category"],
                "color": d["color"],
                "icon": d["icon"],
                "amount": d["amount"],
                "currency": d["currency"],
                "converted_amount": d["converted_amount"],
                "base_currency": d["base_currency"],
                "billing_date": d["billing_date"],
                "source": d["source"],
                "created_at": d["created_at"],
                "updated_at": d["updated_at"],
                "updated_by": d["updated_by"] or device_id,
                "deleted_at": d["deleted_at"],
            }
        )

    return {
        "schema_version": SYNC_SCHEMA_VERSION,
        "device_id": device_id,
        "device_name": state["device_name"],
        "exported_at": now,
        "settings": settings_payload,
        "currencies": currencies,
        "templates": templates,
        "subscriptions": subscriptions,
        "payment_history": payment_history,
    }


def _recompute_incoming_rate_pivot(
    incoming_currencies: List[Dict[str, Any]],
    incoming_base: str,
    target_base: str,
    local_rates: Dict[str, float],
) -> float:
    if incoming_base == target_base:
        return 1.0
    for cur in incoming_currencies:
        if str(cur.get("code", "")).upper() == target_base:
            val = float(cur.get("rate_to_base", 0) or 0)
            if math.isfinite(val) and val > 0:
                return 1.0 / val
    local_in_rate = float(local_rates.get(incoming_base, 0) or 0)
    if math.isfinite(local_in_rate) and local_in_rate > 0:
        return local_in_rate
    return 1.0


def merge_bundle(
    conn: sqlite3.Connection, incoming: Dict[str, Any], client_ip: str = ""
) -> Dict[str, Any]:
    if not isinstance(incoming, dict):
        raise ValueError("Пакет синхронизации должен быть JSON-объектом")
    schema_ver = int(incoming.get("schema_version", 1))
    if schema_ver > SYNC_SCHEMA_VERSION:
        raise ValueError(
            f"Неподдерживаемая версия схемы синхронизации ({schema_ver}). Обновите SubPulse."
        )

    peer_id = str(incoming.get("device_id") or "unknown-peer")
    peer_name = str(incoming.get("device_name") or "Device")
    now = utc_now_iso()

    stats: Dict[str, int] = {
        "settings_updated": 0,
        "currencies_applied": 0,
        "currencies_skipped": 0,
        "templates_applied": 0,
        "templates_skipped": 0,
        "subscriptions_applied": 0,
        "subscriptions_skipped": 0,
        "payments_applied": 0,
        "payments_skipped": 0,
        "payments_deduplicated": 0,
        "conflicts_resolved": 0,
    }

    local_settings_row = conn.execute("SELECT * FROM settings WHERE id = 1").fetchone()
    local_base = str(local_settings_row["base_currency"]).upper() if local_settings_row else "RUB"
    winning_base = local_base

    local_rates_map: Dict[str, float] = {
        str(r["code"]).upper(): float(r["rate_to_base"])
        for r in conn.execute("SELECT code, rate_to_base FROM currencies WHERE deleted_at IS NULL").fetchall()
    }

    inc_settings = incoming.get("settings") if isinstance(incoming.get("settings"), dict) else None
    incoming_base = (
        str(inc_settings.get("rates_base_currency") or inc_settings.get("base_currency") or local_base)
        .strip()
        .upper()
        if inc_settings
        else local_base
    )

    if inc_settings and local_settings_row is not None:
        loc_budget_key = _lww_key(
            local_settings_row["budget_updated_at"], None, local_settings_row["budget_updated_by"]
        )
        inc_budget_key = _lww_key(
            inc_settings.get("budget_updated_at"), None, inc_settings.get("budget_updated_by") or peer_id
        )
        if inc_budget_key > loc_budget_key and inc_settings.get("base_currency"):
            new_base = str(inc_settings["base_currency"]).strip().upper()
            new_budget = round(float(inc_settings.get("monthly_budget", local_settings_row["monthly_budget"])), 2)
            if new_base != local_base:
                winning_base = new_base
                pivot_row = next(
                    (
                        c
                        for c in (incoming.get("currencies") or [])
                        if str(c.get("code", "")).upper() == local_base
                        and float(c.get("rate_to_base", 0) or 0) > 0
                    ),
                    None,
                )
                local_new_base_rate = local_rates_map.get(new_base, 0.0)
                if local_new_base_rate > 0:
                    factor = 1.0 / local_new_base_rate
                elif pivot_row is not None:
                    factor = float(pivot_row["rate_to_base"])
                else:
                    factor = 1.0
                for code, old_rate in local_rates_map.items():
                    rebased = 1.0 if code == new_base else max(0.000001, round(old_rate * factor, 6))
                    conn.execute(
                        "UPDATE currencies SET rate_to_base = ? WHERE code = ?",
                        (rebased, code),
                    )
                    local_rates_map[code] = rebased
            conn.execute(
                """
                UPDATE settings
                SET base_currency = ?, monthly_budget = ?, budget_updated_at = ?, budget_updated_by = ?, updated_at = ?
                WHERE id = 1
                """,
                (
                    new_base,
                    new_budget,
                    str(inc_settings.get("budget_updated_at") or now),
                    str(inc_settings.get("budget_updated_by") or peer_id),
                    now,
                ),
            )
            stats["settings_updated"] += 1

        loc_rates_key = _lww_key(
            local_settings_row["rates_meta_updated_at"], None, local_settings_row["rates_meta_updated_by"]
        )
        inc_rates_key = _lww_key(
            inc_settings.get("rates_meta_updated_at"), None, inc_settings.get("rates_meta_updated_by") or peer_id
        )
        if inc_rates_key > loc_rates_key:
            conn.execute(
                """
                UPDATE settings
                SET rates_last_updated_at = ?, rates_last_source = ?,
                    rates_meta_updated_at = ?, rates_meta_updated_by = ?
                WHERE id = 1
                """,
                (
                    str(inc_settings.get("rates_last_updated_at") or ""),
                    str(inc_settings.get("rates_last_source") or "manual"),
                    str(inc_settings.get("rates_meta_updated_at") or now),
                    str(inc_settings.get("rates_meta_updated_by") or peer_id),
                ),
            )
            stats["settings_updated"] += 1

        loc_layout_key = _lww_key(
            local_settings_row["layout_updated_at"], None, local_settings_row["layout_updated_by"]
        )
        inc_layout_key = _lww_key(
            inc_settings.get("layout_updated_at"), None, inc_settings.get("layout_updated_by") or peer_id
        )
        if inc_layout_key > loc_layout_key:
            conn.execute(
                """
                UPDATE settings
                SET dashboard_layout_json = ?, layout_updated_at = ?, layout_updated_by = ?
                WHERE id = 1
                """,
                (
                    str(inc_settings.get("dashboard_layout_json") or ""),
                    str(inc_settings.get("layout_updated_at") or now),
                    str(inc_settings.get("layout_updated_by") or peer_id),
                ),
            )
            stats["settings_updated"] += 1

    inc_currencies = incoming.get("currencies") or []
    rate_factor = _recompute_incoming_rate_pivot(
        inc_currencies, incoming_base, winning_base, local_rates_map
    )
    for cur in inc_currencies:
        code = str(cur.get("code") or "").strip().upper()
        if not code:
            continue
        inc_upd = str(cur.get("updated_at") or "")
        inc_del = str(cur["deleted_at"]) if cur.get("deleted_at") else None
        inc_by = str(cur.get("updated_by") or peer_id)
        if code == winning_base:
            inc_del = None

        raw_rate = float(cur.get("rate_to_base", 1.0) or 1.0)
        if code == winning_base:
            eff_rate = 1.0
        else:
            eff_rate = round(raw_rate * rate_factor, 6)
            if not math.isfinite(eff_rate) or eff_rate <= 0:
                eff_rate = 0.000001

        existing = conn.execute("SELECT * FROM currencies WHERE code = ?", (code,)).fetchone()
        if existing is None:
            conn.execute(
                """
                INSERT INTO currencies (
                    code, name, symbol, rate_to_base, is_manual, sort_order,
                    created_at, updated_at, updated_by, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    code,
                    str(cur.get("name") or code),
                    str(cur.get("symbol") or code),
                    eff_rate,
                    1 if cur.get("is_manual") else 0,
                    int(cur.get("sort_order", 0)),
                    str(cur.get("created_at") or inc_upd or now),
                    inc_upd or now,
                    inc_by,
                    inc_del,
                ),
            )
            stats["currencies_applied"] += 1
        else:
            loc_key = _lww_key(existing["updated_at"], existing["deleted_at"], existing["updated_by"])
            inc_key = _lww_key(inc_upd, inc_del, inc_by)
            if inc_key > loc_key:
                if existing["updated_at"] != inc_upd and existing["updated_by"] != inc_by:
                    stats["conflicts_resolved"] += 1
                conn.execute(
                    """
                    UPDATE currencies
                    SET name = ?, symbol = ?, rate_to_base = ?, is_manual = ?,
                        sort_order = ?, updated_at = ?, updated_by = ?, deleted_at = ?
                    WHERE code = ?
                    """,
                    (
                        str(cur.get("name") or existing["name"]),
                        str(cur.get("symbol") or existing["symbol"]),
                        eff_rate,
                        1 if cur.get("is_manual") else 0,
                        int(cur.get("sort_order", existing["sort_order"])),
                        inc_upd or now,
                        inc_by,
                        inc_del,
                        code,
                    ),
                )
                stats["currencies_applied"] += 1
            else:
                stats["currencies_skipped"] += 1

    conn.execute(
        "UPDATE currencies SET rate_to_base = 1.0, deleted_at = NULL WHERE code = ?",
        (winning_base,),
    )

    for tpl in incoming.get("templates") or []:
        t_uuid = str(tpl.get("uuid") or "").strip()
        if not t_uuid:
            continue
        inc_upd = str(tpl.get("updated_at") or "")
        inc_del = str(tpl["deleted_at"]) if tpl.get("deleted_at") else None
        inc_by = str(tpl.get("updated_by") or peer_id)

        existing = conn.execute("SELECT * FROM templates WHERE uuid = ?", (t_uuid,)).fetchone()
        if existing is None:
            conn.execute(
                """
                INSERT INTO templates (
                    uuid, name, category, amount, currency, billing_cycle,
                    color, icon, payment_method, url, notes, sort_order,
                    created_at, updated_at, updated_by, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    t_uuid,
                    str(tpl["name"]),
                    str(tpl.get("category") or "Другое"),
                    float(tpl["amount"]),
                    str(tpl["currency"]).upper(),
                    str(tpl["billing_cycle"]),
                    str(tpl.get("color") or "#0a84ff"),
                    str(tpl.get("icon") or "layers"),
                    str(tpl.get("payment_method") or ""),
                    str(tpl.get("url") or ""),
                    str(tpl.get("notes") or ""),
                    int(tpl.get("sort_order", 0)),
                    str(tpl.get("created_at") or inc_upd or now),
                    inc_upd or now,
                    inc_by,
                    inc_del,
                ),
            )
            stats["templates_applied"] += 1
        else:
            loc_key = _lww_key(existing["updated_at"], existing["deleted_at"], existing["updated_by"])
            inc_key = _lww_key(inc_upd, inc_del, inc_by)
            if inc_key > loc_key:
                if existing["updated_at"] != inc_upd and existing["updated_by"] != inc_by:
                    stats["conflicts_resolved"] += 1
                conn.execute(
                    """
                    UPDATE templates
                    SET name = ?, category = ?, amount = ?, currency = ?, billing_cycle = ?,
                        color = ?, icon = ?, payment_method = ?, url = ?, notes = ?,
                        sort_order = ?, updated_at = ?, updated_by = ?, deleted_at = ?
                    WHERE uuid = ?
                    """,
                    (
                        str(tpl["name"]),
                        str(tpl.get("category") or "Другое"),
                        float(tpl["amount"]),
                        str(tpl["currency"]).upper(),
                        str(tpl["billing_cycle"]),
                        str(tpl.get("color") or "#0a84ff"),
                        str(tpl.get("icon") or "layers"),
                        str(tpl.get("payment_method") or ""),
                        str(tpl.get("url") or ""),
                        str(tpl.get("notes") or ""),
                        int(tpl.get("sort_order", 0)),
                        inc_upd or now,
                        inc_by,
                        inc_del,
                        t_uuid,
                    ),
                )
                stats["templates_applied"] += 1
            else:
                stats["templates_skipped"] += 1

    sub_uuid_to_local_id: Dict[str, Optional[int]] = {}
    for sub in incoming.get("subscriptions") or []:
        s_uuid = str(sub.get("uuid") or "").strip()
        if not s_uuid:
            continue
        inc_upd = str(sub.get("updated_at") or "")
        inc_del = str(sub["deleted_at"]) if sub.get("deleted_at") else None
        inc_by = str(sub.get("updated_by") or peer_id)

        existing = conn.execute("SELECT * FROM subscriptions WHERE uuid = ?", (s_uuid,)).fetchone()
        if existing is None:
            cur = conn.execute(
                """
                INSERT INTO subscriptions (
                    uuid, name, category, amount, currency, billing_cycle,
                    next_billing_date, status, payment_method, color, icon,
                    url, notes, auto_renew, created_at, updated_at, updated_by, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    s_uuid,
                    str(sub["name"]),
                    str(sub.get("category") or "Другое"),
                    float(sub["amount"]),
                    str(sub["currency"]).upper(),
                    str(sub["billing_cycle"]),
                    str(sub["next_billing_date"]),
                    str(sub.get("status") or "active"),
                    str(sub.get("payment_method") or ""),
                    str(sub.get("color") or "#6366f1"),
                    str(sub.get("icon") or ""),
                    str(sub.get("url") or ""),
                    str(sub.get("notes") or ""),
                    1 if sub.get("auto_renew", True) else 0,
                    str(sub.get("created_at") or inc_upd or now),
                    inc_upd or now,
                    inc_by,
                    inc_del,
                ),
            )
            local_id = int(cur.lastrowid)
            sub_uuid_to_local_id[s_uuid] = local_id if inc_del is None else None
            stats["subscriptions_applied"] += 1
        else:
            loc_id = int(existing["id"])
            loc_key = _lww_key(existing["updated_at"], existing["deleted_at"], existing["updated_by"])
            inc_key = _lww_key(inc_upd, inc_del, inc_by)
            if inc_key > loc_key:
                if existing["updated_at"] != inc_upd and existing["updated_by"] != inc_by:
                    stats["conflicts_resolved"] += 1
                conn.execute(
                    """
                    UPDATE subscriptions
                    SET name = ?, category = ?, amount = ?, currency = ?, billing_cycle = ?,
                        next_billing_date = ?, status = ?, payment_method = ?, color = ?, icon = ?,
                        url = ?, notes = ?, auto_renew = ?, updated_at = ?, updated_by = ?, deleted_at = ?
                    WHERE uuid = ?
                    """,
                    (
                        str(sub["name"]),
                        str(sub.get("category") or "Другое"),
                        float(sub["amount"]),
                        str(sub["currency"]).upper(),
                        str(sub["billing_cycle"]),
                        str(sub["next_billing_date"]),
                        str(sub.get("status") or "active"),
                        str(sub.get("payment_method") or ""),
                        str(sub.get("color") or "#6366f1"),
                        str(sub.get("icon") or ""),
                        str(sub.get("url") or ""),
                        str(sub.get("notes") or ""),
                        1 if sub.get("auto_renew", True) else 0,
                        inc_upd or now,
                        inc_by,
                        inc_del,
                        s_uuid,
                    ),
                )
                if inc_del is not None:
                    conn.execute(
                        "UPDATE payment_history SET subscription_id = NULL WHERE subscription_id = ?",
                        (loc_id,),
                    )
                    sub_uuid_to_local_id[s_uuid] = None
                else:
                    conn.execute(
                        "UPDATE payment_history SET subscription_id = ? WHERE subscription_uuid = ? AND subscription_id IS NULL",
                        (loc_id, s_uuid),
                    )
                    sub_uuid_to_local_id[s_uuid] = loc_id
                stats["subscriptions_applied"] += 1
            else:
                sub_uuid_to_local_id[s_uuid] = loc_id if existing["deleted_at"] is None else None
                stats["subscriptions_skipped"] += 1

    for row in conn.execute("SELECT id, uuid FROM subscriptions WHERE deleted_at IS NULL").fetchall():
        sub_uuid_to_local_id.setdefault(str(row["uuid"]), int(row["id"]))

    for pay in incoming.get("payment_history") or []:
        p_uuid = str(pay.get("uuid") or "").strip() or new_uuid()
        s_uuid = str(pay["subscription_uuid"]).strip() if pay.get("subscription_uuid") else None
        billing_date = str(pay["billing_date"])
        inc_source = str(pay.get("source") or "auto")
        inc_upd = str(pay.get("updated_at") or pay.get("created_at") or now)
        inc_del = str(pay["deleted_at"]) if pay.get("deleted_at") else None
        inc_by = str(pay.get("updated_by") or peer_id)
        resolved_sub_id = sub_uuid_to_local_id.get(s_uuid) if s_uuid else None

        existing = None
        if s_uuid:
            existing = conn.execute(
                "SELECT * FROM payment_history WHERE subscription_uuid = ? AND billing_date = ?",
                (s_uuid, billing_date),
            ).fetchone()
        if existing is None:
            existing = conn.execute(
                "SELECT * FROM payment_history WHERE uuid = ?", (p_uuid,)
            ).fetchone()

        if existing is None:
            conn.execute(
                """
                INSERT INTO payment_history (
                    uuid, subscription_id, subscription_uuid, subscription_name,
                    category, color, icon, amount, currency, converted_amount,
                    base_currency, billing_date, source, created_at, updated_at, updated_by, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    p_uuid,
                    resolved_sub_id,
                    s_uuid,
                    str(pay["subscription_name"]),
                    str(pay.get("category") or "Другое"),
                    str(pay.get("color") or "#6366f1"),
                    str(pay.get("icon") or "layers"),
                    round(float(pay["amount"]), 2),
                    str(pay["currency"]).upper(),
                    max(0.0, round(float(pay.get("converted_amount", pay["amount"])), 2)),
                    str(pay.get("base_currency") or winning_base).upper(),
                    billing_date,
                    inc_source,
                    str(pay.get("created_at") or inc_upd),
                    inc_upd,
                    inc_by,
                    inc_del,
                ),
            )
            stats["payments_applied"] += 1
        else:
            loc_del_ms = parse_iso_ms(existing["deleted_at"])
            loc_upd_ms = parse_iso_ms(existing["updated_at"])
            inc_del_ms = parse_iso_ms(inc_del)
            inc_upd_ms = parse_iso_ms(inc_upd)

            loc_is_deleted = existing["deleted_at"] is not None and loc_del_ms >= loc_upd_ms
            inc_is_deleted = inc_del is not None and inc_del_ms >= inc_upd_ms

            should_apply = False
            if loc_is_deleted != inc_is_deleted:
                if inc_is_deleted and inc_del_ms > loc_upd_ms:
                    should_apply = True
                elif not inc_is_deleted and inc_upd_ms > loc_del_ms:
                    should_apply = True
            elif not loc_is_deleted and not inc_is_deleted:
                if inc_source == "manual" and str(existing["source"]) == "auto":
                    should_apply = True
                    stats["conflicts_resolved"] += 1
                elif inc_source == "auto" and str(existing["source"]) == "manual":
                    should_apply = False
                else:
                    if str(existing["uuid"]) != p_uuid:
                        stats["payments_deduplicated"] += 1
                    should_apply = _lww_key(inc_upd, inc_del, inc_by) > _lww_key(
                        existing["updated_at"], existing["deleted_at"], existing["updated_by"]
                    )
            else:
                should_apply = _lww_key(inc_upd, inc_del, inc_by) > _lww_key(
                    existing["updated_at"], existing["deleted_at"], existing["updated_by"]
                )

            if should_apply:
                conn.execute(
                    """
                    UPDATE payment_history
                    SET subscription_id = ?, subscription_uuid = COALESCE(?, subscription_uuid),
                        subscription_name = ?, category = ?, color = ?, icon = ?,
                        amount = ?, currency = ?, converted_amount = ?, base_currency = ?,
                        source = ?, updated_at = ?, updated_by = ?, deleted_at = ?
                    WHERE id = ?
                    """,
                    (
                        resolved_sub_id,
                        s_uuid,
                        str(pay["subscription_name"]),
                        str(pay.get("category") or "Другое"),
                        str(pay.get("color") or "#6366f1"),
                        str(pay.get("icon") or "layers"),
                        round(float(pay["amount"]), 2),
                        str(pay["currency"]).upper(),
                        max(0.0, round(float(pay.get("converted_amount", pay["amount"])), 2)),
                        str(pay.get("base_currency") or winning_base).upper(),
                        inc_source,
                        inc_upd,
                        inc_by,
                        inc_del,
                        int(existing["id"]),
                    ),
                )
                stats["payments_applied"] += 1
            else:
                if str(existing["uuid"]) != p_uuid:
                    stats["payments_deduplicated"] += 1
                stats["payments_skipped"] += 1

    _sync_settings_exchange_rates_snapshot(conn)
    _update_sync_peer_metadata(conn, peer_id, peer_name, now, client_ip=client_ip)
    return stats


def export_snapshot_file(conn: sqlite3.Connection, passphrase: str = "") -> Dict[str, Any]:
    bundle = export_bundle(conn)
    cleaned_pass = (passphrase or "").strip()
    if not cleaned_pass:
        return {
            "format": SYNC_SNAPSHOT_FORMAT,
            "v": SYNC_SCHEMA_VERSION,
            "encrypted": False,
            "exported_at": bundle["exported_at"],
            "bundle": bundle,
        }
    salt = os.urandom(16)
    key = _derive_key_from_passphrase(cleaned_pass, salt)
    envelope = encrypt_json_envelope(bundle, key)
    return {
        "format": SYNC_SNAPSHOT_FORMAT,
        "v": SYNC_SCHEMA_VERSION,
        "encrypted": True,
        "exported_at": bundle["exported_at"],
        "salt": _b64u_encode(salt),
        "nonce": envelope["nonce"],
        "ciphertext": envelope["ciphertext"],
    }


def import_snapshot_file(
    conn: sqlite3.Connection, snapshot: Dict[str, Any], passphrase: str = ""
) -> Dict[str, Any]:
    if not isinstance(snapshot, dict) or snapshot.get("format") != SYNC_SNAPSHOT_FORMAT:
        raise ValueError("Файл не является корректным снимком SubPulse (.subpulse-sync)")
    if snapshot.get("encrypted"):
        cleaned_pass = (passphrase or "").strip()
        if not cleaned_pass:
            raise SyncCryptoError("Файл зашифрован — введите пароль для расшифровки")
        try:
            salt = _b64u_decode(str(snapshot["salt"]))
        except Exception as exc:
            raise SyncCryptoError("Повреждена соль шифрования в файле снимка") from exc
        key = _derive_key_from_passphrase(cleaned_pass, salt)
        bundle = decrypt_json_envelope(snapshot, key)
    else:
        bundle = snapshot.get("bundle")
        if not isinstance(bundle, dict):
            raise ValueError("В файле снимка отсутствует блок данных 'bundle'")
    return merge_bundle(conn, bundle)


def detect_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127."):
                return str(ip)
    except OSError:
        pass
    return "127.0.0.1"


def detect_mdns_hostname() -> str:
    try:
        host = socket.gethostname().strip()
        if not host:
            return "localhost.local"
        if host.lower().endswith(".local"):
            return host
        return f"{host}.local"
    except OSError:
        return "localhost.local"


def _bind_preferred_lan_port(preferred: int = DEFAULT_AUTO_SYNC_PORT) -> int:
    if preferred > 1024:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind(("0.0.0.0", preferred))
                return int(preferred)
        except OSError:
            pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("0.0.0.0", 0))
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        return int(sock.getsockname()[1])


class SyncSessionManager:
    """Manages isolated LAN listener for BOTH persistent paired devices AND one-time QR pairing."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        # Ephemeral one-time pairing / legacy session state
        self._token: Optional[str] = None
        self._key_bytes: Optional[bytes] = None
        self._pair_code: Optional[str] = None
        self._attempts_left: int = 0
        self._mac_ecdh_priv: Optional[ec.EllipticCurvePrivateKey] = None
        self._mac_ecdh_pub_b64u: str = ""
        self._handshake_token: Optional[str] = None
        self._expires_at_mono: float = 0.0
        self._expires_at_iso: str = ""
        # Shared isolated LAN listener state
        self._host: str = ""
        self._port: int = 0
        self._persistent: bool = False
        self._server: Any = None
        self._thread: Optional[threading.Thread] = None
        self._last_exchange_at: str = ""
        self._last_exchange_stats: Optional[Dict[str, int]] = None
        self._last_paired_device_name: str = ""

    def _clear_ephemeral_locked(self) -> None:
        self._token = None
        self._key_bytes = None
        self._pair_code = None
        self._attempts_left = 0
        self._mac_ecdh_priv = None
        self._mac_ecdh_pub_b64u = ""
        self._handshake_token = None
        self._expires_at_mono = 0.0
        self._expires_at_iso = ""

    def _stop_listener_locked(self) -> None:
        server = self._server
        thread = self._thread
        self._server = None
        self._thread = None
        self._port = 0
        self._host = ""
        self._persistent = False
        if server is not None:
            server.should_exit = True
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=2.0)

    def _ensure_listener_locked(self, preferred_port: int, persistent: bool) -> int:
        if self._server is not None and self._thread is not None and self._thread.is_alive():
            if persistent:
                self._persistent = True
            return self._port
        port = _bind_preferred_lan_port(preferred_port)
        self._host = detect_lan_ip()
        self._port = port
        self._persistent = persistent
        self._start_lan_listener_locked(port)
        return port

    def is_ephemeral_active(self) -> bool:
        with self._lock:
            if not self._token:
                return False
            if time.monotonic() >= self._expires_at_mono:
                self._clear_ephemeral_locked()
                if not self._persistent:
                    self._stop_listener_locked()
                return False
            return True

    def is_active(self) -> bool:
        return self.is_ephemeral_active()

    def is_listener_running(self) -> bool:
        with self._lock:
            return self._server is not None and self._thread is not None and self._thread.is_alive()

    def public_status(self) -> Dict[str, Any]:
        with self._lock:
            eph_active = bool(self._token) and time.monotonic() < self._expires_at_mono
            if self._token and not eph_active:
                self._clear_ephemeral_locked()
                if not self._persistent:
                    self._stop_listener_locked()
            running = self._server is not None and self._thread is not None and self._thread.is_alive()
            return {
                "active": eph_active,
                "listener_running": running,
                "persistent": self._persistent and running,
                "host": self._host if running else detect_lan_ip(),
                "mdns": detect_mdns_hostname(),
                "port": self._port if running else 0,
                "expires_at": self._expires_at_iso if eph_active else "",
                "attempts_left": self._attempts_left if eph_active else 0,
                "last_exchange_at": self._last_exchange_at,
                "last_exchange_stats": self._last_exchange_stats,
                "last_paired_device_name": self._last_paired_device_name,
            }

    def sync_listener_with_db(self) -> None:
        """Start/stop persistent LAN listener on app launch according to SQLite settings."""
        with db_session() as conn:
            st = get_sync_state(conn)
            enabled = bool(st.get("auto_sync_enabled"))
            saved_port = int(st.get("auto_sync_port") or DEFAULT_AUTO_SYNC_PORT)
        if enabled:
            with self._lock:
                port = self._ensure_listener_locked(saved_port, persistent=True)
            if port != saved_port:
                with db_session() as conn:
                    set_auto_sync_enabled_db(conn, True, port=port)
        else:
            with self._lock:
                self._persistent = False
                if not self._token:
                    self._stop_listener_locked()

    def set_auto_sync(self, enabled: bool, start_listener: bool = True) -> Dict[str, Any]:
        with db_session() as conn:
            st = get_sync_state(conn)
            saved_port = int(st.get("auto_sync_port") or DEFAULT_AUTO_SYNC_PORT)

        bound_port = saved_port
        with self._lock:
            if enabled and start_listener:
                bound_port = self._ensure_listener_locked(saved_port, persistent=True)
            else:
                self._persistent = False
                if not self._token:
                    self._stop_listener_locked()

        with db_session() as conn:
            updated = set_auto_sync_enabled_db(conn, enabled, port=bound_port)
        return updated

    def start_session(
        self,
        ttl_seconds: int = DEFAULT_SESSION_TTL_SECONDS,
        start_listener: bool = True,
        mode: str = "pair",
    ) -> Dict[str, Any]:
        ttl = max(30, min(int(ttl_seconds), 900))
        with db_session() as conn:
            st = get_sync_state(conn)
            device_id = st["device_id"]
            device_name = st["device_name"]
            preferred_port = int(st.get("auto_sync_port") or DEFAULT_AUTO_SYNC_PORT)
            auto_sync = bool(st.get("auto_sync_enabled"))

        with self._lock:
            token = _b64u_encode(secrets.token_bytes(32))
            key_bytes = secrets.token_bytes(32)
            pair_code = f"{secrets.randbelow(1_000_000):06d}"
            mac_priv, mac_pub_b64u = generate_ecdh_p256_keypair()
            expires_at_iso = (
                datetime.now(timezone.utc) + timedelta(seconds=ttl)
            ).isoformat(timespec="milliseconds")

            self._token = token
            self._key_bytes = key_bytes
            self._pair_code = pair_code
            self._attempts_left = DEFAULT_PAIR_MAX_ATTEMPTS
            self._mac_ecdh_priv = mac_priv
            self._mac_ecdh_pub_b64u = mac_pub_b64u
            self._handshake_token = None
            self._expires_at_mono = time.monotonic() + ttl
            self._expires_at_iso = expires_at_iso

            if start_listener:
                port = self._ensure_listener_locked(preferred_port, persistent=auto_sync)
                host = self._host
            else:
                port = 0
                host = detect_lan_ip()

            mdns = detect_mdns_hostname()
            pair_uri = f"sp://{host}:{port}/{pair_code}"
            qr_payload = {
                "v": 2 if mode == "pair" else SYNC_SCHEMA_VERSION,
                "mode": mode,
                "host": host,
                "mdns": mdns,
                "port": port,
                "token": token,
                "key": _b64u_encode(key_bytes),
                "mac_device_id": device_id,
                "mac_name": device_name,
                "expires_at": expires_at_iso,
            }
            return {
                "active": True,
                "mode": mode,
                "host": host,
                "mdns": mdns,
                "port": port,
                "pair_code": pair_code,
                "pair_code_display": format_pair_code(pair_code),
                "pair_uri": pair_uri,
                "attempts_left": DEFAULT_PAIR_MAX_ATTEMPTS,
                "expires_at": expires_at_iso,
                "ttl_seconds": ttl,
                "qr_payload": qr_payload,
            }

    def stop_session(self, stop_persistent: bool = False) -> Dict[str, Any]:
        with self._lock:
            self._clear_ephemeral_locked()
            if stop_persistent or not self._persistent:
                self._stop_listener_locked()
        return {"active": False}

    def _start_lan_listener_locked(self, port: int) -> None:
        import uvicorn
        from fastapi import FastAPI, Header, HTTPException, Request, status

        sync_app = FastAPI(title="SubPulse Sync Listener", docs_url=None, redoc_url=None)
        manager = self

        @sync_app.get("/api/sync/ping")
        def sync_ping() -> Dict[str, Any]:
            if not manager.is_listener_running():
                raise HTTPException(status_code=status.HTTP_410_GONE, detail="Sync listener inactive")
            with db_session() as conn:
                device_id = get_local_device_id(conn)
            return {"ok": True, "v": SYNC_SCHEMA_VERSION, "mac_device_id": device_id}

        @sync_app.post("/api/sync/pair/init")
        def sync_pair_init_lan(payload: Dict[str, Any]) -> Dict[str, Any]:
            pair_code = str(payload.get("pair_code") or "")
            client_pub = str(payload.get("client_pub") or "")
            try:
                return manager.handle_pair_init(pair_code, client_pub)
            except SyncRateLimitError as exc:
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
            except SyncAuthError as exc:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
            except SyncCryptoError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        @sync_app.post("/api/sync/pair/complete")
        def sync_pair_complete_lan(
            envelope: Dict[str, Any],
            request: Request,
            authorization: Optional[str] = Header(default=None),
        ) -> Dict[str, Any]:
            token = ""
            if authorization and authorization.lower().startswith("bearer "):
                token = authorization[7:].strip()
            client_ip = request.client.host if request.client else ""
            try:
                return manager.handle_pair_complete(token, envelope, client_ip=client_ip)
            except SyncAuthError as exc:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
            except SyncCryptoError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

        @sync_app.post("/api/sync/exchange")
        def sync_exchange_lan(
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
                return manager.handle_encrypted_exchange(
                    token, envelope, device_id=x_device_id, client_ip=client_ip
                )
            except SyncAuthError as exc:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
            except SyncCryptoError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

        config = uvicorn.Config(
            app=sync_app,
            host="0.0.0.0",
            port=port,
            log_level="warning",
            log_config=None,
            access_log=False,
        )
        server = uvicorn.Server(config)
        self._server = server

        def _serve() -> None:
            server.run()

        thread = threading.Thread(target=_serve, name="subpulse-sync-lan", daemon=True)
        self._thread = thread
        thread.start()

    def handle_pair_init(self, pair_code: str, client_pub_b64u: str) -> Dict[str, Any]:
        """ECDH P-256 handshake authenticated by short 6-digit pairing code (with brute-force limit)."""
        submitted = normalize_pair_code(pair_code)
        with self._lock:
            if not self._pair_code or not self._mac_ecdh_priv:
                raise SyncAuthError("Сессия привязки не активна. Сгенерируйте новый код на Mac.")
            if time.monotonic() >= self._expires_at_mono:
                self._clear_ephemeral_locked()
                if not self._persistent:
                    self._stop_listener_locked()
                raise SyncAuthError("Срок действия кода привязки истёк.")
            if self._attempts_left <= 0:
                self._clear_ephemeral_locked()
                if not self._persistent:
                    self._stop_listener_locked()
                raise SyncRateLimitError("Превышено число попыток. Сгенерируйте новый код на Mac.")
            if len(submitted) != 6 or not hmac.compare_digest(submitted, self._pair_code):
                self._attempts_left -= 1
                left = self._attempts_left
                if left <= 0:
                    self._clear_ephemeral_locked()
                    if not self._persistent:
                        self._stop_listener_locked()
                    raise SyncRateLimitError(
                        "Превышено число попыток — код аннулирован. Создайте новый на Mac."
                    )
                raise SyncAuthError(f"Неверный код привязки. Осталось попыток: {left}.")

            session_key = derive_ecdh_pairing_key(self._mac_ecdh_priv, client_pub_b64u, self._pair_code)
            handshake_token = _b64u_encode(secrets.token_bytes(32))
            self._key_bytes = session_key
            self._handshake_token = handshake_token
            mac_pub_b64u = self._mac_ecdh_pub_b64u

        with db_session() as conn:
            st = get_sync_state(conn)
            mac_device_id = st["device_id"]
            mac_name = st["device_name"]

        return {
            "ok": True,
            "mac_pub": mac_pub_b64u,
            "handshake_token": handshake_token,
            "mac_device_id": mac_device_id,
            "mac_name": mac_name,
            "mac_mdns": detect_mdns_hostname(),
        }

    def _validate_ephemeral_token_and_get_key(self, token: str) -> bytes:
        with self._lock:
            if not self._key_bytes:
                raise SyncAuthError("Сессия синхронизации не активна")
            if time.monotonic() >= self._expires_at_mono:
                self._clear_ephemeral_locked()
                if not self._persistent:
                    self._stop_listener_locked()
                raise SyncAuthError("Срок действия QR-сессии истёк")
            valid_legacy = bool(self._token and token and hmac.compare_digest(token, self._token))
            valid_ecdh = bool(
                self._handshake_token and token and hmac.compare_digest(token, self._handshake_token)
            )
            if not (valid_legacy or valid_ecdh):
                raise SyncAuthError("Неверный токен синхронизации")
            return self._key_bytes

    def handle_pair_complete(
        self, token: str, envelope: Dict[str, Any], client_ip: str = ""
    ) -> Dict[str, Any]:
        pairing_key = self._validate_ephemeral_token_and_get_key(token)
        payload = decrypt_json_envelope(envelope, pairing_key)

        peer_id = str(payload.get("device_id") or "").strip()
        peer_name = str(payload.get("device_name") or "Android").strip()[:80]
        if not peer_id:
            raise ValueError("Отсутствует device_id устройства Android")

        permanent_token = _b64u_encode(secrets.token_bytes(32))
        permanent_key = secrets.token_bytes(32)
        permanent_key_b64u = _b64u_encode(permanent_key)
        token_hash = hash_device_token(permanent_token)

        incoming_bundle = payload.get("bundle")
        merge_stats: Optional[Dict[str, int]] = None

        with db_session() as conn:
            st = get_sync_state(conn)
            mac_device_id = st["device_id"]
            mac_name = st["device_name"]
            save_paired_device(
                conn,
                device_id=peer_id,
                device_name=peer_name,
                token_hash=token_hash,
                aes_key_b64u=permanent_key_b64u,
                client_ip=client_ip,
            )
            # Automatically turn on persistent auto-sync listener on pairing
            preferred_port = self._port or int(st.get("auto_sync_port") or DEFAULT_AUTO_SYNC_PORT)
            set_auto_sync_enabled_db(conn, True, port=preferred_port)
            if isinstance(incoming_bundle, dict):
                merge_stats = merge_bundle(conn, incoming_bundle, client_ip=client_ip)
            response_bundle = export_bundle(conn)

        now = utc_now_iso()
        with self._lock:
            # One-time pairing token consumed immediately!
            self._clear_ephemeral_locked()
            self._persistent = True
            self._last_exchange_at = now
            self._last_exchange_stats = merge_stats
            self._last_paired_device_name = peer_name
            host = self._host or detect_lan_ip()
            port = self._port or preferred_port

        response_data = {
            "paired": True,
            "device_token": permanent_token,
            "device_key": permanent_key_b64u,
            "mac_device_id": mac_device_id,
            "mac_name": mac_name,
            "mac_host": host,
            "mac_mdns": detect_mdns_hostname(),
            "port": port,
            "stats": merge_stats,
            "bundle": response_bundle,
        }
        return {
            "ok": True,
            "synced_at": now,
            "envelope": encrypt_json_envelope(response_data, pairing_key),
        }

    def _resolve_exchange_key(
        self, token: str, device_id: Optional[str]
    ) -> Tuple[bytes, Optional[str]]:
        # 1. Persistent paired device auth (X-Device-Id + permanent Bearer token)
        if device_id and device_id.strip():
            norm_dev = device_id.strip()
            with db_session() as conn:
                rec = _get_paired_device_secret(conn, norm_dev)
            if rec is None:
                raise SyncAuthError("Устройство отвязано или не найдено на Mac")
            if not token or not hmac.compare_digest(hash_device_token(token), rec["token_hash"]):
                raise SyncAuthError("Неверный постоянный токен устройства")
            return _b64u_decode(rec["aes_key"]), norm_dev

        # 2. Legacy ephemeral one-time session auth
        return self._validate_ephemeral_token_and_get_key(token), None

    def handle_encrypted_exchange(
        self,
        token: str,
        envelope: Dict[str, Any],
        device_id: Optional[str] = None,
        client_ip: str = "",
    ) -> Dict[str, Any]:
        key_bytes, paired_dev_id = self._resolve_exchange_key(token, device_id)
        incoming_bundle = decrypt_json_envelope(envelope, key_bytes)

        with db_session() as conn:
            merge_stats = merge_bundle(conn, incoming_bundle, client_ip=client_ip)
            response_bundle = export_bundle(conn)

        now = utc_now_iso()
        with self._lock:
            self._last_exchange_at = now
            self._last_exchange_stats = merge_stats

        encrypted_response = encrypt_json_envelope(response_bundle, key_bytes)
        return {
            "ok": True,
            "stats": merge_stats,
            "envelope": encrypted_response,
            "synced_at": now,
            "paired_device_id": paired_dev_id,
        }


sync_session_manager = SyncSessionManager()
