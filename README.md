<div align="center">
  <img src="packaging/SubPulse.png" width="96" height="96" alt="SubPulse icon" />
  <h1>SubPulse</h1>
  <p><strong>Local-first recurring subscription &amp; personal budget tracker for macOS</strong></p>
  <p>Dark Mode aesthetic · Zero paid APIs · SQLite storage · Standalone <code>SubPulse.app</code></p>
</div>

---

## Features

- **Dashboard & KPIs** — monthly total with budget limit progress bar, yearly projection, upcoming charges (including overdue parity), and top spending category.
- **Customizable Overview Builder** — reorder panels via drag-and-drop or arrow buttons, hide/re-add widgets from the catalog, customize widget titles, widths, horizon days, and default forecast modes. Layout persists in SQLite.
- **Interactive Charts** — category donut breakdown (click to cross-filter subscriptions; compact formatting for large currencies like `UZS`/`KZT`) and 12-month forecast (`Actual charges` / `Normalized` / `Cumulative`, `Bar` / `Area`).
- **Full Subscriptions CRUD** — add, edit (live preview card), pause/resume, delete (centered confirmation modal), search (`⌘K`), filter by status/category/currency, and sort.
- **Automatic Rollover & Payment History** — active subscriptions with `auto_renew` automatically record past billing dates (`source='auto'`) and advance `next_billing_date` with month-end clamping (`Jan 31 → Feb 28 → Mar 31`). Manual subscriptions stay overdue with a one-click **Mark Paid** button (`source='manual'`). History is preserved even after deleting a subscription (`ON DELETE SET NULL`).
- **Editable Currencies & Live FX Rates** — full CRUD for custom ISO currencies (`RUB`, `USD`, `EUR`, `KZT`, `UZS`, `TRY`, `GBP`, etc.) with Russian `Intl.DisplayNames` autofill, search by code or name, live rate updates via `open.er-api.com` (fallback: `cdn.jsdelivr.net/@fawazahmed0/currency-api`), manual/fixed-rate lock flag, and offline resilience.
- **Sidebar Preview Switcher (`ПОКАЗЫВАТЬ В`)** — visually convert all amounts and budget limit into any currency without modifying your real `base_currency` in SQLite (keeping the budget percentage identical).
- **Managed Quick Templates** — SQLite-backed brand presets with edit/delete directly in the modal and in Settings.
- **CSV Import / Export** — UTF-8 BOM export (Excel/Numbers compatible), template download, drag-and-drop import with validation; uses native macOS Save dialog inside `SubPulse.app`.

## Screenshots

| Overview (RUB) | Overview (UZS Preview) |
|---|---|
| ![Overview RUB](docs/screenshots/overview-rub.png) | ![Overview UZS](docs/screenshots/overview-uzs.png) |

| Widget Builder Mode | Subscriptions |
|---|---|
| ![Widget Builder](docs/screenshots/overview-builder.png) | ![Subscriptions](docs/screenshots/subscriptions.png) |

| Currencies & Templates Settings |
|---|
| ![Settings](docs/screenshots/settings-currencies.png) |

## Tech Stack

- **Backend:** Python 3.9+, FastAPI, Pydantic v2, SQLite3 (WAL mode), Uvicorn, httpx, pytest
- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide Icons
- **Desktop Packaging:** `pywebview` (native macOS Cocoa / `WKWebView`) + `PyInstaller` (`arm64`)

## Data Storage & First Run

On first launch without an existing database, SubPulse automatically creates the SQLite file, runs soft migrations, and seeds realistic demo subscriptions (12 items), default currencies (`RUB`, `USD`, `EUR`), and 9 quick templates:

- **Packaged `SubPulse.app`:** `~/Library/Application Support/SubPulse/subpulse.db` (logs in `~/Library/Logs/SubPulse/subpulse.log`)
- **Dev mode:** `backend/data/subpulse.db`
- **Override:** set `SUBPULSE_DB_PATH=/path/to/file.db`

No accounts, telemetry, or paid/external API keys are required. FX rate fetching uses free public endpoints only when you explicitly click **Update Rates** or add a new currency.

## Quick Start (Development)

```bash
chmod +x start.sh
./start.sh
```

- UI: `http://127.0.0.1:5173`
- API Health: `http://127.0.0.1:8000/api/health`
- OpenAPI Docs: `http://127.0.0.1:8000/docs`

### Manual Start

```bash
# Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# Frontend (new terminal)
cd frontend
npm install
npm run dev
```

## Build Standalone `SubPulse.app` (macOS)

Install desktop build dependencies once in `backend/.venv`:

```bash
backend/.venv/bin/pip install "pywebview>=5.1,<6.0" "pyinstaller>=6.6,<7.0" "pillow>=10.0,<12.0"
```

Then run:

```bash
chmod +x packaging/build_app.sh
./packaging/build_app.sh
```

This builds `frontend/dist`, generates `packaging/SubPulse.icns`, bundles `SubPulse.app` via PyInstaller, signs it ad-hoc outside iCloud/File Provider extended attributes, and verifies the signature with `codesign --verify --deep --strict`.

> **Gatekeeper notice (ad-hoc signed builds):** Downloaded releases are **not** notarized with an Apple Developer ID certificate. If macOS displays *"SubPulse is damaged"* or *"cannot be opened because the developer cannot be verified"*, either:
> 1. Right-click `SubPulse.app` → **Open** (or allow it in **System Settings → Privacy & Security → Open Anyway**), or
> 2. Remove the quarantine attribute in Terminal:
>    ```bash
>    xattr -cr /Applications/SubPulse.app
>    ```

## Run API Tests

```bash
cd backend
.venv/bin/python -m pytest -v
```

Tests run against isolated temporary SQLite databases and never touch your personal data.

---

## 🇷🇺 Краткое описание (RU)

**SubPulse** — локальное приложение для учёта регулярных подписок и личного бюджета в эстетике **macOS Dark Mode**.

- **Работает полностью локально** на SQLite (без аккаунтов, подписок и платных API). При первом запуске без базы автоматически создаётся SQLite-файл с демо-набором (12 подписок, `RUB`/`USD`/`EUR`, 9 шаблонов).
- **Возможности:** дашборд с конструктором виджетов (drag-and-drop, стрелки, скрытие, свои заголовки и ширина), графики категорий и прогноз на 12 месяцев, автопродление с историей платежей (`payment_history`) и кнопкой «Отметить оплаченной», редактируемые валюты с автообновлением курсов (`open.er-api.com` + резервный `fawazahmed0/currency-api`), режим предпросмотра валюты в сайдбаре (`ПОКАЗЫВАТЬ В`), управляемые шаблоны и CSV импорт/экспорт.
- **Запуск в dev-режиме:** `./start.sh`.
- **Сборка автономного `SubPulse.app`:** `./packaging/build_app.sh` (база хранится в `~/Library/Application Support/SubPulse/subpulse.db`). Если macOS Gatekeeper блокирует неподписанную/ad-hoc сборку — выполните `xattr -cr /Applications/SubPulse.app` или откройте через правый клик → «Открыть».
- **Автотесты API:** `cd backend && .venv/bin/python -m pytest -v`.

## License

[MIT](LICENSE)
