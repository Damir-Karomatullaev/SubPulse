from __future__ import annotations

import base64
import copy
import json
import sqlite3
from pathlib import Path
from typing import Dict

import pytest
from fastapi.testclient import TestClient

from app.database import db_session, fetch_all_subscriptions, init_db, list_payment_history
from app.main import app
from app.sync import (
    decrypt_json_envelope,
    encrypt_json_envelope,
    export_bundle,
    export_snapshot_file,
    import_snapshot_file,
    merge_bundle,
    sync_session_manager,
)


def _b64u_decode(val: str) -> bytes:
    pad = "=" * (-len(val) % 4)
    return base64.urlsafe_b64decode((val + pad).encode("ascii"))


@pytest.fixture
def sync_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "mac.db"
    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_path))
    sync_session_manager.stop_session()
    with TestClient(app) as client:
        yield client, db_path
    sync_session_manager.stop_session()


def _create_isolated_db(path: Path) -> None:
    init_db(path)


def test_pre_sync_migration_creates_backup_and_backfills_uuids(tmp_path: Path) -> None:
    legacy_db = tmp_path / "legacy_subpulse.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.execute(
        """
        CREATE TABLE subscriptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Другое',
            amount REAL NOT NULL CHECK (amount > 0),
            currency TEXT NOT NULL,
            billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')),
            next_billing_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
            payment_method TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '#6366f1',
            icon TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            auto_renew INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            base_currency TEXT NOT NULL DEFAULT 'RUB',
            monthly_budget REAL NOT NULL DEFAULT 15000.0,
            exchange_rates TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "INSERT INTO settings (id, base_currency, monthly_budget, exchange_rates, updated_at) VALUES (1, 'RUB', 25000, '{\"RUB\":1,\"USD\":92}', '2026-01-01T10:00:00+00:00')"
    )
    conn.execute(
        """
        INSERT INTO subscriptions (
            name, category, amount, currency, billing_cycle,
            next_billing_date, status, created_at, updated_at
        ) VALUES ('Legacy Sub', 'Облако', 500, 'RUB', 'monthly', '2026-12-30', 'active', '2026-01-01T10:00:00+00:00', '2026-01-01T10:00:00+00:00')
        """
    )
    conn.execute(
        """
        CREATE TABLE payment_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            subscription_id INTEGER,
            subscription_name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Другое',
            color TEXT NOT NULL DEFAULT '#6366f1',
            icon TEXT NOT NULL DEFAULT 'layers',
            amount REAL NOT NULL CHECK (amount > 0),
            currency TEXT NOT NULL,
            converted_amount REAL NOT NULL CHECK (converted_amount >= 0),
            base_currency TEXT NOT NULL,
            billing_date TEXT NOT NULL,
            source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
            created_at TEXT NOT NULL,
            UNIQUE (subscription_id, billing_date),
            FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL
        )
        """
    )
    conn.execute(
        """
        INSERT INTO payment_history (
            subscription_id, subscription_name, category, amount, currency,
            converted_amount, base_currency, billing_date, source, created_at
        ) VALUES (1, 'Legacy Sub', 'Облако', 500, 'RUB', 500, 'RUB', '2026-11-30', 'auto', '2026-11-30T10:00:00+00:00')
        """
    )
    conn.commit()
    conn.close()

    init_db(legacy_db)

    backups = list(tmp_path.glob("legacy_subpulse.db.pre-sync-*.bak"))
    assert len(backups) == 1

    with db_session(legacy_db) as c:
        subs = fetch_all_subscriptions(c)
        assert len(subs) == 1
        assert subs[0]["id"] == 1
        assert subs[0]["name"] == "Legacy Sub"
        assert len(subs[0]["uuid"]) == 36
        pays = list_payment_history(c)
        assert len(pays) == 1
        assert pays[0]["subscription_uuid"] == subs[0]["uuid"]
        assert len(pays[0]["uuid"]) == 36

    # Second init_db must be idempotent and NOT create a second backup
    init_db(legacy_db)
    assert len(list(tmp_path.glob("legacy_subpulse.db.pre-sync-*.bak"))) == 1


def test_lww_tombstones_and_independent_settings_groups(tmp_path: Path) -> None:
    mac_db = tmp_path / "mac.db"
    android_db = tmp_path / "android.db"
    _create_isolated_db(mac_db)
    _create_isolated_db(android_db)

    # Create a shared subscription on Mac
    sub_uuid = "11111111-1111-4111-8111-111111111111"
    with db_session(mac_db) as mc:
        mc.execute(
            """
            INSERT INTO subscriptions (
                uuid, name, category, amount, currency, billing_cycle,
                next_billing_date, status, payment_method, color, icon, url, notes,
                auto_renew, created_at, updated_at, updated_by, deleted_at
            ) VALUES (?, 'Shared Cloud', 'Облако', 100, 'RUB', 'monthly', '2026-12-30', 'active', '', '#0ea5e9', '', '', '', 1,
                      '2026-12-01T10:00:00.000+00:00', '2026-12-01T10:00:00.000+00:00', 'mac-device', NULL)
            """,
            (sub_uuid,),
        )
        # Mac sets baseline settings timestamps older than edits below
        mc.execute(
            "UPDATE settings SET budget_updated_at = '2026-12-01T00:00:00.000+00:00', budget_updated_by = 'mac-device', layout_updated_at = '2026-12-20T12:00:00.000+00:00', layout_updated_by = 'mac-device', dashboard_layout_json = '[{\"id\":\"custom\"}]' WHERE id = 1"
        )
        mac_bundle = export_bundle(mc)

    # Initial sync Mac -> Android (Android starts from older baseline timestamps)
    with db_session(android_db) as ac:
        ac.execute(
            "UPDATE settings SET budget_updated_at = '2026-12-01T00:00:00.000+00:00', layout_updated_at = '2026-12-01T00:00:00.000+00:00', rates_meta_updated_at = '2026-12-01T00:00:00.000+00:00' WHERE id = 1"
        )
        merge_bundle(ac, mac_bundle)
        # Android updates monthly_budget (different settings group!)
        ac.execute(
            "UPDATE settings SET monthly_budget = 42000, budget_updated_at = '2026-12-21T09:00:00.000+00:00', budget_updated_by = 'android-device' WHERE id = 1"
        )
        # Android edits Shared Cloud amount with an OLDER timestamp than Mac's delete below
        ac.execute(
            "UPDATE subscriptions SET amount = 199, updated_at = '2026-12-10T10:00:00.000+00:00', updated_by = 'android-device' WHERE uuid = ?",
            (sub_uuid,),
        )
        android_bundle = export_bundle(ac)

    # Mac deletes Shared Cloud with a NEWER timestamp
    with db_session(mac_db) as mc:
        mc.execute(
            "UPDATE subscriptions SET deleted_at = '2026-12-22T15:00:00.000+00:00', updated_at = '2026-12-22T15:00:00.000+00:00', updated_by = 'mac-device' WHERE uuid = ?",
            (sub_uuid,),
        )
        merge_bundle(mc, android_bundle)
        # Deleted sub must NOT resurrect from Android's older edit
        assert fetch_all_subscriptions(mc) == []
        # Independent settings groups BOTH preserved!
        row = mc.execute("SELECT monthly_budget, dashboard_layout_json FROM settings WHERE id = 1").fetchone()
        assert float(row["monthly_budget"]) == 42000.0
        assert row["dashboard_layout_json"] == '[{"id":"custom"}]'
        mac_bundle_after = export_bundle(mc)

    # Push back Mac -> Android -> Shared Cloud deleted on Android too
    with db_session(android_db) as ac:
        merge_bundle(ac, mac_bundle_after)
        assert fetch_all_subscriptions(ac) == []
        row = ac.execute("SELECT monthly_budget, dashboard_layout_json FROM settings WHERE id = 1").fetchone()
        assert float(row["monthly_budget"]) == 42000.0
        assert row["dashboard_layout_json"] == '[{"id":"custom"}]'


def test_concurrent_rollover_dedup_and_manual_beats_auto(tmp_path: Path) -> None:
    mac_db = tmp_path / "mac.db"
    android_db = tmp_path / "android.db"
    _create_isolated_db(mac_db)
    _create_isolated_db(android_db)

    sub_uuid = "22222222-2222-4222-8222-222222222222"
    for db_file, dev_id, pay_uuid, src, ts in [
        (mac_db, "mac-1", "aaaa-mac", "auto", "2026-12-20T12:00:00.000+00:00"),
        (android_db, "and-1", "bbbb-and", "manual", "2026-12-19T12:00:00.000+00:00"),
    ]:
        with db_session(db_file) as c:
            c.execute(
                """
                INSERT INTO subscriptions (
                    uuid, name, category, amount, currency, billing_cycle,
                    next_billing_date, status, payment_method, color, icon, url, notes,
                    auto_renew, created_at, updated_at, updated_by, deleted_at
                ) VALUES (?, 'Music', 'Музыка', 299, 'RUB', 'monthly', '2027-01-01', 'active', '', '#1db954', '', '', '', 1, ?, ?, ?, NULL)
                """,
                (sub_uuid, ts, ts, dev_id),
            )
            sub_id = int(c.execute("SELECT id FROM subscriptions WHERE uuid = ?", (sub_uuid,)).fetchone()["id"])
            c.execute(
                """
                INSERT INTO payment_history (
                    uuid, subscription_id, subscription_uuid, subscription_name, category, color, icon,
                    amount, currency, converted_amount, base_currency, billing_date, source,
                    created_at, updated_at, updated_by, deleted_at
                ) VALUES (?, ?, ?, 'Music', 'Музыка', '#1db954', 'music', 299, 'RUB', 299, 'RUB', '2026-12-01', ?, ?, ?, ?, NULL)
                """,
                (pay_uuid, sub_id, sub_uuid, src, ts, ts, dev_id),
            )

    with db_session(android_db) as ac:
        and_bundle = export_bundle(ac)

    with db_session(mac_db) as mc:
        stats = merge_bundle(mc, and_bundle)
        pays = list_payment_history(mc)
        # Strictly 1 row (no duplicate!) and 'manual' beat 'auto' even with earlier timestamp
        assert len(pays) == 1
        assert pays[0]["source"] == "manual"
        assert stats["conflicts_resolved"] >= 1


def test_cross_base_currency_sync_rebases_rates(tmp_path: Path) -> None:
    mac_db = tmp_path / "mac.db"
    android_db = tmp_path / "android.db"
    _create_isolated_db(mac_db)
    _create_isolated_db(android_db)

    # Seed currencies on both; Mac is RUB (USD=100, EUR=110)
    with db_session(mac_db) as mc:
        mc.executemany(
            """
            INSERT OR REPLACE INTO currencies (code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at, updated_by, deleted_at)
            VALUES (?, ?, ?, ?, 0, ?, '2026-12-01T00:00:00.000+00:00', '2026-12-01T00:00:00.000+00:00', 'mac', NULL)
            """,
            [("RUB", "Рубль", "₽", 1.0, 0), ("USD", "Доллар", "$", 100.0, 1), ("EUR", "Евро", "€", 110.0, 2)],
        )
        mc.execute(
            "UPDATE settings SET base_currency = 'RUB', monthly_budget = 10000, budget_updated_at = '2026-12-01T00:00:00.000+00:00', budget_updated_by = 'mac' WHERE id = 1"
        )

    # Android switched base currency to USD later (1 RUB = 0.01 USD, 1 EUR = 1.1 USD)
    with db_session(android_db) as ac:
        ac.executemany(
            """
            INSERT OR REPLACE INTO currencies (code, name, symbol, rate_to_base, is_manual, sort_order, created_at, updated_at, updated_by, deleted_at)
            VALUES (?, ?, ?, ?, 0, ?, '2026-12-02T00:00:00.000+00:00', '2026-12-02T00:00:00.000+00:00', 'and', NULL)
            """,
            [("RUB", "Рубль", "₽", 0.01, 0), ("USD", "Доллар", "$", 1.0, 1), ("EUR", "Евро", "€", 1.1, 2)],
        )
        ac.execute(
            "UPDATE settings SET base_currency = 'USD', monthly_budget = 100, budget_updated_at = '2026-12-02T00:00:00.000+00:00', budget_updated_by = 'and' WHERE id = 1"
        )
        and_bundle = export_bundle(ac)

    with db_session(mac_db) as mc:
        merge_bundle(mc, and_bundle)
        row = mc.execute("SELECT base_currency, monthly_budget FROM settings WHERE id = 1").fetchone()
        assert row["base_currency"] == "USD"
        assert float(row["monthly_budget"]) == 100.0
        rates = {r["code"]: float(r["rate_to_base"]) for r in mc.execute("SELECT code, rate_to_base FROM currencies").fetchall()}
        assert rates["USD"] == pytest.approx(1.0)
        assert rates["RUB"] == pytest.approx(0.01, rel=1e-3)
        assert rates["EUR"] == pytest.approx(1.1, rel=1e-3)


def test_encrypted_qr_exchange_and_auth_guards(sync_env) -> None:
    client, db_path = sync_env
    start = client.post("/api/sync/session/start", json={"ttl_seconds": 120, "start_listener": False})
    assert start.status_code == 200
    qr = start.json()["qr_payload"]
    token = qr["token"]
    key_bytes = _b64u_decode(qr["key"])

    # Build a fake Android bundle with a new subscription
    android_bundle = {
        "schema_version": 1,
        "device_id": "android-test-phone",
        "device_name": "Pixel 9",
        "exported_at": "2026-12-24T12:00:00.000+00:00",
        "settings": None,
        "currencies": [],
        "templates": [],
        "subscriptions": [
            {
                "uuid": "33333333-3333-4333-8333-333333333333",
                "name": "Android Added App",
                "category": "Продуктивность",
                "amount": 499.0,
                "currency": "RUB",
                "billing_cycle": "monthly",
                "next_billing_date": "2027-01-15",
                "status": "active",
                "payment_method": "Google Pay",
                "color": "#0a84ff",
                "icon": "layers",
                "url": "",
                "notes": "",
                "auto_renew": True,
                "created_at": "2026-12-24T12:00:00.000+00:00",
                "updated_at": "2026-12-24T12:00:00.000+00:00",
                "updated_by": "android-test-phone",
                "deleted_at": None,
            }
        ],
        "payment_history": [],
    }
    envelope = encrypt_json_envelope(android_bundle, key_bytes)

    # Missing/wrong token rejected
    assert client.post("/api/sync/exchange", json=envelope).status_code == 401
    assert (
        client.post("/api/sync/exchange", json=envelope, headers={"Authorization": "Bearer wrong"}).status_code
        == 401
    )

    # Tampered ciphertext rejected
    bad_env = copy.deepcopy(envelope)
    bad_env["ciphertext"] = "AAAA" + bad_env["ciphertext"][4:]
    assert (
        client.post("/api/sync/exchange", json=bad_env, headers={"Authorization": f"Bearer {token}"}).status_code
        == 400
    )

    # Valid encrypted exchange succeeds and returns Mac's seeded subscriptions + new Android sub
    res = client.post(
        "/api/sync/exchange",
        json=envelope,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["stats"]["subscriptions_applied"] == 1

    decrypted = decrypt_json_envelope(body["envelope"], key_bytes)
    names = {s["name"] for s in decrypted["subscriptions"] if s["deleted_at"] is None}
    assert "Android Added App" in names
    assert len(names) == 13  # 12 demo + 1 from Android

    # Stopping session invalidates token immediately
    assert client.post("/api/sync/session/stop").status_code == 200
    assert (
        client.post("/api/sync/exchange", json=envelope, headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )


def test_snapshot_file_export_and_import_with_passphrase(tmp_path: Path) -> None:
    mac_db = tmp_path / "mac.db"
    other_db = tmp_path / "other.db"
    _create_isolated_db(mac_db)
    _create_isolated_db(other_db)

    with db_session(mac_db) as mc:
        mc.execute(
            """
            INSERT INTO subscriptions (
                uuid, name, category, amount, currency, billing_cycle,
                next_billing_date, status, payment_method, color, icon, url, notes,
                auto_renew, created_at, updated_at, updated_by, deleted_at
            ) VALUES ('44444444-4444-4444-8444-444444444444', 'Snapshot Sub', 'Облако', 250, 'RUB', 'monthly', '2027-01-10', 'active', '', '#0ea5e9', '', '', '', 1,
                      '2026-12-24T12:00:00.000+00:00', '2026-12-24T12:00:00.000+00:00', 'mac', NULL)
            """
        )
        plain_snap = export_snapshot_file(mc, passphrase="")
        enc_snap = export_snapshot_file(mc, passphrase="strong-demo-password")

    assert plain_snap["encrypted"] is False
    assert enc_snap["encrypted"] is True
    assert "Snapshot Sub" not in json.dumps(enc_snap)

    with db_session(other_db) as oc:
        with pytest.raises(Exception):
            import_snapshot_file(oc, enc_snap, passphrase="wrong-password")
        with pytest.raises(Exception):
            import_snapshot_file(oc, enc_snap, passphrase="")
        with pytest.raises(ValueError):
            import_snapshot_file(oc, {"format": "invalid"}, passphrase="")

        stats = import_snapshot_file(oc, enc_snap, passphrase="strong-demo-password")
        assert stats["subscriptions_applied"] == 1
        assert [s["name"] for s in fetch_all_subscriptions(oc)] == ["Snapshot Sub"]


def test_persistent_pairing_auto_sync_and_unpair_revocation(sync_env) -> None:
    client, db_path = sync_env

    # 1. Start one-time pairing QR session
    start = client.post("/api/sync/pair/start", json={"ttl_seconds": 120, "start_listener": False})
    assert start.status_code == 200
    qr = start.json()["qr_payload"]
    assert qr["mode"] == "pair"
    assert qr["mdns"].endswith(".local")
    pairing_token = qr["token"]
    pairing_key = _b64u_decode(qr["key"])

    # 2. Android completes pairing with its device_id + initial bundle
    android_bundle = {
        "schema_version": 1,
        "device_id": "android-persist-1",
        "device_name": "Pixel 9 Pro",
        "exported_at": "2026-12-25T09:00:00.000+00:00",
        "settings": None,
        "currencies": [],
        "templates": [],
        "subscriptions": [
            {
                "uuid": "55555555-5555-4555-8555-555555555555",
                "name": "Persistent Paired Sub",
                "category": "Облако",
                "amount": 350.0,
                "currency": "RUB",
                "billing_cycle": "monthly",
                "next_billing_date": "2027-01-20",
                "status": "active",
                "payment_method": "",
                "color": "#0ea5e9",
                "icon": "cloud",
                "url": "",
                "notes": "",
                "auto_renew": True,
                "created_at": "2026-12-25T09:00:00.000+00:00",
                "updated_at": "2026-12-25T09:00:00.000+00:00",
                "updated_by": "android-persist-1",
                "deleted_at": None,
            }
        ],
        "payment_history": [],
    }
    pair_env = encrypt_json_envelope(
        {"device_id": "android-persist-1", "device_name": "Pixel 9 Pro", "bundle": android_bundle},
        pairing_key,
    )
    pair_res = client.post(
        "/api/sync/pair/complete",
        json=pair_env,
        headers={"Authorization": f"Bearer {pairing_token}"},
    )
    assert pair_res.status_code == 200
    pair_data = decrypt_json_envelope(pair_res.json()["envelope"], pairing_key)
    assert pair_data["paired"] is True
    perm_token = pair_data["device_token"]
    perm_key = _b64u_decode(pair_data["device_key"])

    # 3. One-time pairing token MUST be consumed (replay rejected with 401!)
    replay_res = client.post(
        "/api/sync/pair/complete",
        json=pair_env,
        headers={"Authorization": f"Bearer {pairing_token}"},
    )
    assert replay_res.status_code == 401

    # 4. Raw bearer token MUST NOT be stored plaintext in paired_devices
    with db_session(db_path) as conn:
        row = conn.execute(
            "SELECT token_hash, device_name FROM paired_devices WHERE device_id = 'android-persist-1'"
        ).fetchone()
        assert row is not None
        assert row["token_hash"] != perm_token
        assert len(row["token_hash"]) == 64  # SHA-256 hex

    # 5. Silent auto-sync exchange works WITHOUT any active QR session!
    status_res = client.get("/api/sync/status").json()
    assert status_res["auto_sync_enabled"] is True
    assert status_res["session"]["active"] is False
    assert len(status_res["paired_devices"]) == 1

    followup_bundle = copy.deepcopy(android_bundle)
    followup_bundle["subscriptions"][0]["amount"] = 777.0
    followup_bundle["subscriptions"][0]["updated_at"] = "2026-12-25T10:00:00.000+00:00"
    exch_env = encrypt_json_envelope(followup_bundle, perm_key)
    exch_res = client.post(
        "/api/sync/exchange",
        json=exch_env,
        headers={
            "Authorization": f"Bearer {perm_token}",
            "X-Device-Id": "android-persist-1",
        },
    )
    assert exch_res.status_code == 200
    dec_mac = decrypt_json_envelope(exch_res.json()["envelope"], perm_key)
    updated_sub = next(s for s in dec_mac["subscriptions"] if s["uuid"] == "55555555-5555-4555-8555-555555555555")
    assert updated_sub["amount"] == 777.0

    # Wrong permanent token rejected
    assert (
        client.post(
            "/api/sync/exchange",
            json=exch_env,
            headers={"Authorization": "Bearer wrong-token", "X-Device-Id": "android-persist-1"},
        ).status_code
        == 401
    )

    # 6. Unpairing revokes access immediately!
    unpair_res = client.delete("/api/sync/paired-devices/android-persist-1")
    assert unpair_res.status_code == 200
    assert (
        client.post(
            "/api/sync/exchange",
            json=exch_env,
            headers={"Authorization": f"Bearer {perm_token}", "X-Device-Id": "android-persist-1"},
        ).status_code
        == 401
    )

    # 7. Auto-sync toggle persists cleanly
    assert client.patch("/api/sync/settings", json={"auto_sync_enabled": False}).json()["auto_sync_enabled"] is False
    assert client.get("/api/sync/status").json()["auto_sync_enabled"] is False


def test_ecdh_six_digit_pairing_and_bruteforce_lockout(sync_env) -> None:
    from app.sync import derive_ecdh_pairing_key, generate_ecdh_p256_keypair

    client, _db_path = sync_env
    start = client.post("/api/sync/pair/start", json={"ttl_seconds": 120, "start_listener": False}).json()
    pair_code = start["pair_code"]
    assert len(pair_code) == 6 and pair_code.isdigit()
    assert start["pair_code_display"] == f"{pair_code[:3]}-{pair_code[3:]}"
    assert start["pair_uri"].startswith("sp://") and start["pair_uri"].endswith(f"/{pair_code}")
    assert start["attempts_left"] == 5

    android_priv, android_pub_b64u = generate_ecdh_p256_keypair()

    # 1. Complete valid ECDH pairing (code entered with dash!)
    init_res = client.post(
        "/api/sync/pair/init",
        json={"pair_code": f"{pair_code[:3]}-{pair_code[3:]}", "client_pub": android_pub_b64u},
    )
    assert init_res.status_code == 200
    init_body = init_res.json()
    shared_key = derive_ecdh_pairing_key(android_priv, init_body["mac_pub"], pair_code)

    pair_env = encrypt_json_envelope(
        {"device_id": "android-ecdh-1", "device_name": "Galaxy S24"},
        shared_key,
    )
    comp_res = client.post(
        "/api/sync/pair/complete",
        json=pair_env,
        headers={"Authorization": f"Bearer {init_body['handshake_token']}"},
    )
    assert comp_res.status_code == 200
    dec = decrypt_json_envelope(comp_res.json()["envelope"], shared_key)
    assert dec["paired"] is True
    assert dec["device_token"] and dec["device_key"]

    # 2. Brute-force lockout test: 5 wrong codes burn the session completely
    start2 = client.post("/api/sync/pair/start", json={"ttl_seconds": 120, "start_listener": False}).json()
    real_code2 = start2["pair_code"]
    wrong_code = "000000" if real_code2 != "000000" else "999999"
    for i in range(4):
        r = client.post("/api/sync/pair/init", json={"pair_code": wrong_code, "client_pub": android_pub_b64u})
        assert r.status_code == 401
        assert str(4 - i) in r.json()["detail"]
    r5 = client.post("/api/sync/pair/init", json={"pair_code": wrong_code, "client_pub": android_pub_b64u})
    assert r5.status_code == 429
    # Even the REAL code is now rejected!
    assert (
        client.post("/api/sync/pair/init", json={"pair_code": real_code2, "client_pub": android_pub_b64u}).status_code
        == 401
    )


