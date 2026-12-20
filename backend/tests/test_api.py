from __future__ import annotations

import csv
import io
from datetime import date, timedelta
from pathlib import Path
from typing import Iterator

import pytest
from fastapi.testclient import TestClient

from app.analytics import build_forecast_12m
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    db_file = tmp_path / "test_subpulse.db"
    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_file))
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_initial_seed(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["db"] == "connected"
    assert body["subscriptions_count"] == 12

    listing = client.get("/api/subscriptions")
    assert listing.status_code == 200
    data = listing.json()
    assert data["total"] == 12
    assert data["base_currency"] == "RUB"

    names = {item["name"] for item in data["items"]}
    expected_names = {
        "ChatGPT Plus",
        "GitHub Copilot",
        "iCloud+ 2 ТБ",
        "Яндекс Плюс",
        "Spotify",
        "Netflix Standard",
        "Notion Plus",
        "Figma Professional",
        "Кинопоиск HD",
        "World Class Онлайн",
        "Readwise",
        "PlayStation Plus",
    }
    assert names == expected_names

    paused = [i for i in data["items"] if i["status"] == "paused"]
    assert {i["name"] for i in paused} == {"Readwise", "PlayStation Plus"}


def test_crud_and_toggle_status(client: TestClient) -> None:
    today = date.today()
    payload = {
        "name": "Linear Plus",
        "category": "Продуктивность",
        "amount": 10.0,
        "currency": "USD",
        "billing_cycle": "monthly",
        "next_billing_date": (today + timedelta(days=3)).isoformat(),
        "status": "active",
        "payment_method": "Visa *1111",
        "color": "#5E6AD2",
        "notes": "Трекер задач",
        "auto_renew": True,
    }
    create_res = client.post("/api/subscriptions", json=payload)
    assert create_res.status_code == 201
    created = create_res.json()
    sub_id = created["id"]
    assert created["name"] == "Linear Plus"
    assert created["color"] == "#5e6ad2"
    assert created["amount_in_base"] == 920.0
    assert created["monthly_equivalent"] == 920.0
    assert created["yearly_equivalent"] == 11040.0
    assert created["days_until_billing"] == 3

    get_res = client.get(f"/api/subscriptions/{sub_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == sub_id

    patch_res = client.patch(
        f"/api/subscriptions/{sub_id}",
        json={"amount": 15.0, "billing_cycle": "quarterly", "notes": "Командный"},
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["amount"] == 15.0
    assert updated["billing_cycle"] == "quarterly"
    assert updated["amount_in_base"] == 1380.0
    assert updated["monthly_equivalent"] == 460.0
    assert updated["yearly_equivalent"] == 5520.0
    assert updated["notes"] == "Командный"

    toggle_res = client.post(f"/api/subscriptions/{sub_id}/toggle-status")
    assert toggle_res.status_code == 200
    assert toggle_res.json()["status"] == "paused"

    toggle_back = client.post(f"/api/subscriptions/{sub_id}/toggle-status")
    assert toggle_back.status_code == 200
    assert toggle_back.json()["status"] == "active"

    del_res = client.delete(f"/api/subscriptions/{sub_id}")
    assert del_res.status_code == 200
    assert del_res.json() == {"deleted": True, "id": sub_id}

    assert client.get(f"/api/subscriptions/{sub_id}").status_code == 404


def test_validation_and_not_found(client: TestClient) -> None:
    assert client.get("/api/subscriptions/99999").status_code == 404
    assert client.patch("/api/subscriptions/99999", json={"name": "Nope"}).status_code == 404
    assert client.delete("/api/subscriptions/99999").status_code == 404
    assert client.post("/api/subscriptions/99999/toggle-status").status_code == 404

    base = {
        "name": "Bad Sub",
        "category": "Другое",
        "amount": 100,
        "currency": "RUB",
        "billing_cycle": "monthly",
        "next_billing_date": "2026-12-25",
    }

    assert client.post("/api/subscriptions", json={**base, "amount": 0}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "amount": -10}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "currency": "GBP"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "billing_cycle": "daily"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "status": "cancelled"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "next_billing_date": "25-12-2026"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "next_billing_date": "2026-02-30"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "color": "blue"}).status_code == 422
    assert client.post("/api/subscriptions", json={**base, "name": "   "}).status_code == 422

    # Explicit null rejected on PATCH
    first_id = client.get("/api/subscriptions").json()["items"][0]["id"]
    assert client.patch(f"/api/subscriptions/{first_id}", json={"amount": None}).status_code == 422


def test_search_filter_and_sort(client: TestClient) -> None:
    # Cyrillic case-insensitive search
    res = client.get("/api/subscriptions", params={"search": "яндекс"})
    assert res.status_code == 200
    items = res.json()["items"]
    assert len(items) == 1
    assert items[0]["name"] == "Яндекс Плюс"

    paused = client.get("/api/subscriptions", params={"status": "paused"}).json()
    assert paused["total"] == 2

    usd_only = client.get("/api/subscriptions", params={"currency": "USD"}).json()
    assert usd_only["total"] == 5
    assert all(i["currency"] == "USD" for i in usd_only["items"])

    ai_cat = client.get("/api/subscriptions", params={"category": "AI и разработка"}).json()
    assert ai_cat["total"] == 2

    sorted_desc = client.get(
        "/api/subscriptions", params={"sort_by": "monthly_equivalent", "sort_dir": "desc"}
    ).json()["items"]
    amounts = [i["monthly_equivalent"] for i in sorted_desc]
    assert amounts == sorted(amounts, reverse=True)

    # Invalid currency filter
    assert client.get("/api/subscriptions", params={"currency": "JPY"}).status_code == 422


def test_dashboard_summary_and_forecast_month_end_clamping(client: TestClient) -> None:
    res = client.get("/api/dashboard/summary")
    assert res.status_code == 200
    summary = res.json()

    assert summary["base_currency"] == "RUB"
    assert summary["active_count"] == 10
    assert summary["paused_count"] == 2
    assert summary["upcoming_7d_count"] == 4
    assert len(summary["upcoming_7d_items"]) == 4
    assert summary["monthly_total"] > 0
    assert round(summary["monthly_total"] * 12, 0) == pytest.approx(summary["yearly_total"], abs=2.0)
    assert summary["top_category"] is not None
    assert len(summary["by_category"]) >= 1
    assert sum(c["count"] for c in summary["by_category"]) == 10
    assert len(summary["forecast_12m"]) == 12

    # Cumulative must be monotonically non-decreasing
    cumulatives = [pt["cumulative_total"] for pt in summary["forecast_12m"]]
    assert cumulatives == sorted(cumulatives)
    assert cumulatives[-1] == pytest.approx(
        sum(pt["actual_total"] for pt in summary["forecast_12m"]), abs=0.05
    )

    # Verify month-end clamping directly: Jan 31 -> Feb 28 -> Mar 31 -> Apr 30
    subs = [
        {
            "amount": 100.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": "2026-01-31",
            "status": "active",
        }
    ]
    forecast = build_forecast_12m(
        subs,
        base_currency="RUB",
        exchange_rates={"RUB": 1.0, "USD": 92.0, "EUR": 100.0},
        normalized_monthly_raw=100.0,
        today=date(2026, 1, 15),
    )
    assert len(forecast) == 12
    assert all(pt["actual_total"] == 100.0 and pt["charges_count"] == 1 for pt in forecast)

    # Verify overdue subscription advances into current window and future starts on its date
    future_and_overdue = [
        {
            "amount": 50.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": "2026-03-10",
            "status": "active",
        },
        {
            "amount": 200.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": "2025-11-15",
            "status": "active",
        },
    ]
    fc2 = build_forecast_12m(
        future_and_overdue,
        base_currency="RUB",
        exchange_rates={"RUB": 1.0, "USD": 92.0, "EUR": 100.0},
        normalized_monthly_raw=250.0,
        today=date(2026, 1, 10),
    )
    # Jan & Feb only get overdue (200); Mar onwards gets both (250)
    assert fc2[0]["actual_total"] == 200.0
    assert fc2[1]["actual_total"] == 200.0
    assert fc2[2]["actual_total"] == 250.0


def test_csv_export_template_and_import(client: TestClient) -> None:
    export_res = client.get("/api/subscriptions/export/csv")
    assert export_res.status_code == 200
    assert "text/csv" in export_res.headers["content-type"]
    raw_bytes = export_res.content
    assert raw_bytes.startswith(b"\xef\xbb\xbf")

    decoded = raw_bytes.decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(decoded)))
    assert len(rows) == 12
    assert "name" in rows[0] and "auto_renew" in rows[0]

    tpl_res = client.get("/api/subscriptions/export/template")
    assert tpl_res.status_code == 200
    assert tpl_res.content.startswith(b"\xef\xbb\xbf")

    # Import CSV with BOM, semicolon delimiter, Russian decimal comma, and 1 invalid row
    csv_payload = (
        "\ufeffname;category;amount;currency;billing_cycle;next_billing_date;status;auto_renew\n"
        "Imported A;Облако;12,50;EUR;monthly;2027-01-15;active;да\n"
        "Bad Currency;Другое;10;GBP;monthly;2027-01-15;active;true\n"
        "Bad Date;Другое;10;RUB;monthly;not-a-date;active;false\n"
        "Imported B;Музыка;299;RUB;monthly;2027-01-20;paused;нет\n"
    ).encode("utf-8")

    import_res = client.post(
        "/api/subscriptions/import/csv",
        files={"file": ("subs.csv", csv_payload, "text/csv")},
    )
    assert import_res.status_code == 200
    result = import_res.json()
    assert result["imported"] == 2
    assert result["skipped"] == 2
    assert len(result["errors"]) == 2
    assert {i["name"] for i in result["items"]} == {"Imported A", "Imported B"}

    assert client.get("/api/subscriptions").json()["total"] == 14


def test_settings_update_currency_recalculation_and_reset(client: TestClient) -> None:
    initial = client.get("/api/settings").json()
    assert initial["base_currency"] == "RUB"
    assert initial["monthly_budget"] == 15000.0
    assert initial["exchange_rates"]["RUB"] == 1.0

    rub_summary = client.get("/api/dashboard/summary").json()

    patch_res = client.patch(
        "/api/settings",
        json={
            "base_currency": "USD",
            "monthly_budget": 250.0,
            "exchange_rates": {"RUB": 0.01, "USD": 999.0, "EUR": 1.1},
        },
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["base_currency"] == "USD"
    assert updated["monthly_budget"] == 250.0
    # Base currency (USD) rate must always stay 1.0
    assert updated["exchange_rates"]["USD"] == 1.0
    assert updated["exchange_rates"]["RUB"] == 0.01
    assert updated["exchange_rates"]["EUR"] == 1.1

    usd_summary = client.get("/api/dashboard/summary").json()
    assert usd_summary["base_currency"] == "USD"
    assert usd_summary["monthly_total"] < rub_summary["monthly_total"]

    # Reject invalid exchange rates
    assert (
        client.patch("/api/settings", json={"exchange_rates": {"USD": -5}}).status_code
        == 422
    )

    # Create extra subscription, then reset demo data back to 12
    client.post(
        "/api/subscriptions",
        json={
            "name": "Temp Sub",
            "category": "Другое",
            "amount": 500,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": date.today().isoformat(),
        },
    )
    assert client.get("/api/health").json()["subscriptions_count"] == 13

    reset_res = client.post("/api/demo/reset")
    assert reset_res.status_code == 200
    assert reset_res.json() == {"reset": True, "subscriptions_count": 12}
    assert client.get("/api/health").json()["subscriptions_count"] == 12


def test_persistence_across_app_restart(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "persist.db"
    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_file))

    with TestClient(app) as client1:
        res = client1.post(
            "/api/subscriptions",
            json={
                "name": "Persistent Service",
                "category": "Финансы",
                "amount": 750.0,
                "currency": "RUB",
                "billing_cycle": "monthly",
                "next_billing_date": (date.today() + timedelta(days=10)).isoformat(),
            },
        )
        assert res.status_code == 201
        created_id = res.json()["id"]
        client1.patch("/api/settings", json={"monthly_budget": 22000.0})

    # Re-enter lifespan simulating a fresh process restart against the same DB
    with TestClient(app) as client2:
        health = client2.get("/api/health").json()
        assert health["subscriptions_count"] == 13
        fetched = client2.get(f"/api/subscriptions/{created_id}")
        assert fetched.status_code == 200
        assert fetched.json()["name"] == "Persistent Service"
        assert client2.get("/api/settings").json()["monthly_budget"] == 22000.0


def test_soft_migration_from_legacy_schema_preserves_data(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sqlite3

    db_file = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        CREATE TABLE subscriptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'Другое',
            amount REAL NOT NULL CHECK (amount > 0),
            currency TEXT NOT NULL CHECK (currency IN ('RUB', 'USD', 'EUR')),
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
        "INSERT INTO settings (id, base_currency, monthly_budget, exchange_rates, updated_at) VALUES (1, 'RUB', 18000, '{\"RUB\":1,\"USD\":95,\"EUR\":103}', '2026-01-01T00:00:00+00:00')"
    )
    conn.execute(
        """
        INSERT INTO subscriptions (id, name, category, amount, currency, billing_cycle, next_billing_date, status, payment_method, color, icon, url, notes, auto_renew, created_at, updated_at)
        VALUES (42, 'Legacy Netflix', 'Стриминг', 15.0, 'USD', 'monthly', '2027-01-05', 'active', 'Card *1234', '#ff453a', 'film', '', 'Old row', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_file))
    with TestClient(app) as c:
        subs = c.get("/api/subscriptions").json()
        assert subs["total"] == 1
        assert subs["items"][0]["id"] == 42
        assert subs["items"][0]["name"] == "Legacy Netflix"

        settings = c.get("/api/settings").json()
        assert settings["monthly_budget"] == 18000.0
        assert settings["exchange_rates"]["USD"] == 95.0
        assert settings["exchange_rates"]["EUR"] == 103.0

        # Templates should be seeded independently even when subscriptions exist
        tpls = c.get("/api/templates").json()
        assert tpls["total"] == 9

        # Add KZT and create a subscription in KZT (proves CHECK constraint was dropped)
        cur_res = c.post(
            "/api/currencies",
            json={"code": "KZT", "name": "Казахстанский тенге", "symbol": "₸", "rate_to_base": 0.19},
        )
        assert cur_res.status_code == 201
        kzt_sub = c.post(
            "/api/subscriptions",
            json={
                "name": "Yandex KZ",
                "category": "Стриминг",
                "amount": 1500,
                "currency": "KZT",
                "billing_cycle": "monthly",
                "next_billing_date": "2027-01-12",
            },
        )
        assert kzt_sub.status_code == 201
        assert kzt_sub.json()["currency"] == "KZT"
        assert kzt_sub.json()["amount_in_base"] == 285.0


def test_currencies_crud_delete_guards_and_rebase(client: TestClient) -> None:
    res = client.get("/api/currencies")
    assert res.status_code == 200
    codes = [item["code"] for item in res.json()["items"]]
    assert codes == ["RUB", "USD", "EUR"]

    # Add GBP
    create_res = client.post(
        "/api/currencies",
        json={"code": "gbp", "name": "Фунт стерлингов", "symbol": "£", "rate_to_base": 118.5},
    )
    assert create_res.status_code == 201
    gbp = create_res.json()
    assert gbp["code"] == "GBP"
    assert gbp["rate_to_base"] == 118.5

    # Duplicate code rejected
    dup = client.post(
        "/api/currencies",
        json={"code": "GBP", "name": "Dup", "symbol": "£", "rate_to_base": 100.0},
    )
    assert dup.status_code == 409

    # Cannot delete base currency RUB
    assert client.delete("/api/currencies/RUB").status_code == 409

    # Cannot delete USD while used by subscriptions
    assert client.delete("/api/currencies/USD").status_code == 409

    # Patch GBP
    patch_gbp = client.patch(
        "/api/currencies/GBP",
        json={"name": "Британский фунт", "rate_to_base": 120.0},
    )
    assert patch_gbp.status_code == 200
    assert patch_gbp.json()["name"] == "Британский фунт"
    assert patch_gbp.json()["is_manual"] is True

    # Now CSV import with GBP succeeds!
    csv_payload = (
        "name,category,amount,currency,billing_cycle,next_billing_date\n"
        "BBC Select,Стриминг,5,GBP,monthly,2027-01-18\n"
    ).encode("utf-8")
    imp = client.post(
        "/api/subscriptions/import/csv",
        files={"file": ("gbp.csv", csv_payload, "text/csv")},
    )
    assert imp.status_code == 200
    assert imp.json()["imported"] == 1

    # Cannot delete GBP while used by subscription
    assert client.delete("/api/currencies/GBP").status_code == 409

    # Delete GBP subscription, then delete GBP succeeds
    gbp_sub_id = imp.json()["items"][0]["id"]
    assert client.delete(f"/api/subscriptions/{gbp_sub_id}").status_code == 200
    assert client.delete("/api/currencies/GBP").status_code == 200

    # Template-only currency: blocked without rebind_templates, succeeds with rebind_templates=true
    assert client.post(
        "/api/currencies",
        json={"code": "PLN", "name": "Польский злотый", "symbol": "zł", "rate_to_base": 23.0},
    ).status_code == 201
    tpl_pln = client.post(
        "/api/templates",
        json={"name": "PL Service", "category": "Другое", "amount": 20.0, "currency": "PLN", "billing_cycle": "monthly"},
    )
    assert tpl_pln.status_code == 201
    tpl_pln_id = tpl_pln.json()["id"]
    assert client.delete("/api/currencies/PLN").status_code == 409
    rebind_del = client.delete("/api/currencies/PLN?rebind_templates=true")
    assert rebind_del.status_code == 200
    assert rebind_del.json()["rebound_templates"] == 1
    assert rebind_del.json()["rebound_to"] == "RUB"
    all_tpls = client.get("/api/templates").json()["items"]
    assert next(t for t in all_tpls if t["id"] == tpl_pln_id)["currency"] == "RUB"

    # Rebase from RUB to USD keeps conversion invariant
    summary_rub = client.get("/api/dashboard/summary").json()
    usd_rate_before = client.get("/api/settings").json()["exchange_rates"]["USD"]
    client.patch("/api/settings", json={"base_currency": "USD"})
    summary_usd = client.get("/api/dashboard/summary").json()
    assert summary_usd["base_currency"] == "USD"
    expected_usd = summary_rub["monthly_total"] / usd_rate_before
    assert abs(summary_usd["monthly_total"] - expected_usd) < 0.25


def test_fx_refresh_primary_fallback_manual_and_offline(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    from app import fx_rates

    class FakeResp:
        def __init__(self, status_code: int, data: dict):
            self.status_code = status_code
            self._data = data

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=httpx.Request("GET", "https://x"), response=self)

        def json(self) -> dict:
            return self._data

    # Mark EUR as manual fixed rate
    client.patch("/api/currencies/EUR", json={"rate_to_base": 105.0, "is_manual": True})

    # 1. Primary succeeds: USD updated, EUR skipped (manual)
    def fake_primary(url: str, timeout: float = 8.0, **_kwargs):
        assert "open.er-api.com" in url
        return FakeResp(200, {"result": "success", "rates": {"RUB": 1.0, "USD": 0.0125, "EUR": 0.01}})

    monkeypatch.setattr(fx_rates.httpx, "get", fake_primary)
    res1 = client.post("/api/currencies/refresh-rates", json={"override_manual": False})
    assert res1.status_code == 200
    body1 = res1.json()
    assert body1["source"] == "open.er-api.com"
    assert "USD" in body1["updated"]
    assert "EUR" in body1["skipped_manual"]
    rates1 = {c["code"]: c["rate_to_base"] for c in body1["currencies"]}
    assert rates1["USD"] == 80.0
    assert rates1["EUR"] == 105.0  # preserved!

    # 2. Primary fails -> fallback jsdelivr succeeds (and override_manual=True updates EUR)
    def fake_fallback(url: str, timeout: float = 8.0, **_kwargs):
        if "open.er-api.com" in url:
            raise httpx.ConnectError("primary down")
        assert "cdn.jsdelivr.net" in url
        return FakeResp(200, {"date": "2026-12-19", "rub": {"rub": 1.0, "usd": 0.01, "eur": 0.009}})

    monkeypatch.setattr(fx_rates.httpx, "get", fake_fallback)
    res2 = client.post("/api/currencies/refresh-rates", json={"override_manual": True})
    assert res2.status_code == 200
    body2 = res2.json()
    assert "fawazahmed0" in body2["source"]
    rates2 = {c["code"]: c["rate_to_base"] for c in body2["currencies"]}
    assert rates2["USD"] == 100.0
    assert abs(rates2["EUR"] - (1.0 / 0.009)) < 0.001

    # 3. Both providers fail -> 503 and saved rates stay untouched
    def fake_offline(url: str, timeout: float = 8.0, **_kwargs):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(fx_rates.httpx, "get", fake_offline)
    res3 = client.post("/api/currencies/refresh-rates", json={"override_manual": False})
    assert res3.status_code == 503
    after_offline = client.get("/api/settings").json()["exchange_rates"]
    assert after_offline["USD"] == 100.0

    # 4. Single-currency lookup: base returns 1.0, valid code returns inverted rate, offline returns 503
    fx_rates.clear_rates_cache()
    base_lookup = client.get("/api/currencies/lookup/RUB")
    assert base_lookup.status_code == 200
    assert base_lookup.json()["rate_to_base"] == 1.0
    assert base_lookup.json()["source"] == "base"

    monkeypatch.setattr(fx_rates.httpx, "get", fake_offline)
    off_lookup = client.get("/api/currencies/lookup/UZS")
    assert off_lookup.status_code == 503

    calls = {"n": 0}
    def fake_uzs(url: str, timeout: float = 8.0, **_kwargs):
        calls["n"] += 1
        return FakeResp(200, {"result": "success", "rates": {"RUB": 1.0, "UZS": 156.25}})

    monkeypatch.setattr(fx_rates.httpx, "get", fake_uzs)
    uzs_lookup = client.get("/api/currencies/lookup/UZS")
    assert uzs_lookup.status_code == 200
    assert uzs_lookup.json()["code"] == "UZS"
    assert uzs_lookup.json()["rate_to_base"] == 0.0064
    assert uzs_lookup.json()["source"] == "open.er-api.com"
    # Second lookup hits TTL cache
    uzs_lookup_cached = client.get("/api/currencies/lookup/UZS")
    assert uzs_lookup_cached.status_code == 200
    assert calls["n"] == 1
    # Missing code returns 404
    missing_lookup = client.get("/api/currencies/lookup/AMD")
    assert missing_lookup.status_code == 404
    fx_rates.clear_rates_cache()


def test_templates_crud_and_currency_guard(client: TestClient) -> None:
    initial = client.get("/api/templates").json()
    assert initial["total"] == 9

    # Reject unknown currency
    bad = client.post(
        "/api/templates",
        json={
            "name": "BadTpl",
            "category": "Другое",
            "amount": 10,
            "currency": "XYZ",
            "billing_cycle": "monthly",
        },
    )
    assert bad.status_code == 422

    # Create custom template
    created = client.post(
        "/api/templates",
        json={
            "name": "Linear Plus",
            "category": "Продуктивность",
            "amount": 8.0,
            "currency": "USD",
            "billing_cycle": "monthly",
            "color": "#5e5ce6",
            "icon": "layers",
            "payment_method": "Visa *4242",
        },
    )
    assert created.status_code == 201
    tpl_id = created.json()["id"]

    # Update template
    upd = client.patch(f"/api/templates/{tpl_id}", json={"amount": 10.0, "name": "Linear Standard"})
    assert upd.status_code == 200
    assert upd.json()["amount"] == 10.0
    assert upd.json()["name"] == "Linear Standard"

    # Delete template
    assert client.delete(f"/api/templates/{tpl_id}").status_code == 200
    assert client.get("/api/templates").json()["total"] == 9


def test_dashboard_layout_and_upcoming_90d(client: TestClient) -> None:
    layout = client.get("/api/dashboard/layout").json()["widgets"]
    assert len(layout) == 7
    assert layout[0]["id"] == "kpi_monthly"

    # Reorder, hide one widget, customize another
    custom = list(reversed(layout))
    for w in custom:
        if w["id"] == "kpi_yearly":
            w["visible"] = False
        if w["id"] == "upcoming_list":
            w["title"] = "Скорые платежи"
            w["settings"] = {"days": 30}
        if w["id"] == "forecast_chart":
            w["settings"] = {"forecast_mode": "cumulative_total", "chart_kind": "area"}

    saved = client.put("/api/dashboard/layout", json={"widgets": custom})
    assert saved.status_code == 200
    saved_widgets = saved.json()["widgets"]
    assert saved_widgets[0]["id"] == layout[-1]["id"]
    yearly = next(w for w in saved_widgets if w["id"] == "kpi_yearly")
    assert yearly["visible"] is False
    upcoming = next(w for w in saved_widgets if w["id"] == "upcoming_list")
    assert upcoming["title"] == "Скорые платежи"
    assert upcoming["settings"]["days"] == 30

    # Summary includes upcoming_90d_items
    summary = client.get("/api/dashboard/summary").json()
    assert "upcoming_90d_items" in summary
    assert len(summary["upcoming_90d_items"]) >= len(summary["upcoming_30d_items"])

    # Reset back to defaults
    reset = client.post("/api/dashboard/layout/reset")
    assert reset.status_code == 200
    reset_widgets = reset.json()["widgets"]
    assert reset_widgets[0]["id"] == "kpi_monthly"
    assert all(w["visible"] for w in reset_widgets)


def test_auto_rollover_multi_month_clamping_idempotency_and_pause(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.database import db_session, init_db
    from app.rollover import run_auto_rollover

    db_file = tmp_path / "rollover.db"
    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_file))
    init_db(db_file)

    with db_session(db_file) as conn:
        # Active + auto_renew=1 starting Jan 31 -> tests clamping Jan 31 -> Feb 28 -> Mar 31 -> Apr 30
        conn.execute(
            """
            INSERT INTO subscriptions (name, category, amount, currency, billing_cycle, next_billing_date, status, payment_method, color, icon, url, notes, auto_renew, created_at, updated_at)
            VALUES ('Clamp Pro', 'Облако', 10.0, 'USD', 'monthly', '2026-01-31', 'active', 'Visa *1111', '#0a84ff', 'cloud', '', '', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
            """
        )
        # Paused + auto_renew=1 -> MUST NOT roll over
        conn.execute(
            """
            INSERT INTO subscriptions (name, category, amount, currency, billing_cycle, next_billing_date, status, payment_method, color, icon, url, notes, auto_renew, created_at, updated_at)
            VALUES ('Paused Sub', 'Игры', 500.0, 'RUB', 'monthly', '2026-02-01', 'paused', '', '#8b5cf6', 'gamepad', '', '', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
            """
        )
        # Active + auto_renew=0 -> MUST NOT roll over
        conn.execute(
            """
            INSERT INTO subscriptions (name, category, amount, currency, billing_cycle, next_billing_date, status, payment_method, color, icon, url, notes, auto_renew, created_at, updated_at)
            VALUES ('Manual Sub', 'Новости', 300.0, 'RUB', 'monthly', '2026-03-10', 'active', '', '#f59e0b', 'book', '', '', 0, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
            """
        )

    today = date(2026, 4, 15)
    with db_session(db_file) as conn:
        res1 = run_auto_rollover(conn, today=today)
        assert res1["rolled_subscriptions"] == 1
        assert res1["created_payments"] == 3

        rows = conn.execute(
            "SELECT subscription_name, billing_date, source, amount, currency, converted_amount, base_currency FROM payment_history ORDER BY billing_date ASC"
        ).fetchall()
        assert [r["billing_date"] for r in rows] == ["2026-01-31", "2026-02-28", "2026-03-31"]
        assert all(r["source"] == "auto" and r["subscription_name"] == "Clamp Pro" for r in rows)
        assert all(r["converted_amount"] == 920.0 and r["base_currency"] == "RUB" for r in rows)

        clamp_next = conn.execute(
            "SELECT next_billing_date FROM subscriptions WHERE name = 'Clamp Pro'"
        ).fetchone()["next_billing_date"]
        assert clamp_next == "2026-04-30"

        paused_next = conn.execute(
            "SELECT next_billing_date FROM subscriptions WHERE name = 'Paused Sub'"
        ).fetchone()["next_billing_date"]
        assert paused_next == "2026-02-01"

        manual_next = conn.execute(
            "SELECT next_billing_date FROM subscriptions WHERE name = 'Manual Sub'"
        ).fetchone()["next_billing_date"]
        assert manual_next == "2026-03-10"

        # Running rollover a second time MUST be idempotent (0 duplicates!)
        res2 = run_auto_rollover(conn, today=today)
        assert res2["rolled_subscriptions"] == 0
        assert res2["created_payments"] == 0
        total_hist = conn.execute("SELECT COUNT(*) FROM payment_history").fetchone()[0]
        assert total_hist == 3


def test_manual_mark_paid_overdue_parity_and_history_preserved_on_delete(
    client: TestClient,
) -> None:
    overdue_date = (date.today() - timedelta(days=5)).isoformat()
    create_res = client.post(
        "/api/subscriptions",
        json={
            "name": "Manual Hosting",
            "category": "Облако",
            "amount": 1000.0,
            "currency": "RUB",
            "billing_cycle": "monthly",
            "next_billing_date": overdue_date,
            "auto_renew": False,
        },
    )
    assert create_res.status_code == 201
    sub_id = create_res.json()["id"]

    # Overdue manual subscription stays visible in Overview summary (parity with Calendar!)
    summary = client.get("/api/dashboard/summary").json()
    assert summary["overdue_count"] == 1
    assert summary["overdue_total"] == 1000.0
    assert any(i["id"] == sub_id for i in summary["upcoming_7d_items"])

    # Auto-rollover MUST NOT advance auto_renew=False subscription
    assert client.get(f"/api/subscriptions/{sub_id}").json()["next_billing_date"] == overdue_date

    # Mark paid manually -> creates source='manual' row and advances next_billing_date by 1 period
    paid_res = client.post(f"/api/subscriptions/{sub_id}/mark-paid")
    assert paid_res.status_code == 200
    paid_body = paid_res.json()
    assert paid_body["created"] is True
    assert paid_body["payment"]["source"] == "manual"
    assert paid_body["payment"]["billing_date"] == overdue_date
    assert paid_body["subscription"]["next_billing_date"] > overdue_date
    payment_id = paid_body["payment"]["id"]

    # Overview overdue_count drops back to 0
    summary_after = client.get("/api/dashboard/summary").json()
    assert summary_after["overdue_count"] == 0

    # Filter payment history by month
    month_key = overdue_date[:7]
    hist = client.get(f"/api/payments?month={month_key}").json()
    assert hist["total_count"] == 1
    assert hist["total_converted"] == 1000.0
    assert hist["items"][0]["subscription_name"] == "Manual Hosting"
    assert hist["months"][0]["month"] == month_key

    # Deleting subscription keeps payment_history row with subscription_id=None
    assert client.delete(f"/api/subscriptions/{sub_id}").status_code == 200
    hist_after_del = client.get("/api/payments").json()
    kept = next(p for p in hist_after_del["items"] if p["id"] == payment_id)
    assert kept["subscription_id"] is None
    assert kept["subscription_name"] == "Manual Hosting"

    # Delete erroneous payment entry cleanly
    assert client.delete(f"/api/payments/{payment_id}").status_code == 200
    assert client.get("/api/payments").json()["total_count"] == 0
    assert client.delete(f"/api/payments/{payment_id}").status_code == 404


def test_unique_constraint_prevents_duplicate_payment_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.database import db_session, init_db, insert_payment_history

    db_file = tmp_path / "uniq.db"
    monkeypatch.setenv("SUBPULSE_DB_PATH", str(db_file))
    init_db(db_file)

    with db_session(db_file) as conn:
        cur = conn.execute(
            """
            INSERT INTO subscriptions (name, category, amount, currency, billing_cycle, next_billing_date, status, payment_method, color, icon, url, notes, auto_renew, created_at, updated_at)
            VALUES ('Dup Guard', 'Другое', 100.0, 'RUB', 'monthly', '2026-12-20', 'active', '', '#0a84ff', 'layers', '', '', 1, '2026-12-01T00:00:00+00:00', '2026-12-01T00:00:00+00:00')
            """
        )
        sub_id = int(cur.lastrowid)
        p1 = insert_payment_history(
            conn,
            subscription_id=sub_id,
            subscription_name="Dup Guard",
            category="Другое",
            color="#0a84ff",
            icon="layers",
            amount=100.0,
            currency="RUB",
            converted_amount=100.0,
            base_currency="RUB",
            billing_date="2026-11-20",
            source="auto",
        )
        p2 = insert_payment_history(
            conn,
            subscription_id=sub_id,
            subscription_name="Dup Guard",
            category="Другое",
            color="#0a84ff",
            icon="layers",
            amount=100.0,
            currency="RUB",
            converted_amount=100.0,
            base_currency="RUB",
            billing_date="2026-11-20",
            source="auto",
        )
        assert p1 is not None
        assert p2 is None
        assert conn.execute("SELECT COUNT(*) FROM payment_history").fetchone()[0] == 1
