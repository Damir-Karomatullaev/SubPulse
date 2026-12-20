from __future__ import annotations

import json
import math
import re
from datetime import date
from typing import Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Currency = str
BillingCycle = Literal["weekly", "monthly", "quarterly", "yearly"]
SubscriptionStatus = Literal["active", "paused"]
PaymentSource = Literal["auto", "manual"]

CURRENCIES: Tuple[str, ...] = ("RUB", "USD", "EUR")
BILLING_CYCLES: Tuple[str, ...] = ("weekly", "monthly", "quarterly", "yearly")
STATUSES: Tuple[str, ...] = ("active", "paused")

DEFAULT_CURRENCY_META: Tuple[Tuple[str, str, str, int], ...] = (
    ("RUB", "Российский рубль", "₽", 0),
    ("USD", "Доллар США", "$", 1),
    ("EUR", "Евро", "€", 2),
)

CATEGORIES: Tuple[str, ...] = (
    "Стриминг",
    "Музыка",
    "AI и разработка",
    "Облако",
    "Продуктивность",
    "Фитнес",
    "Новости",
    "Игры",
    "Финансы",
    "Другое",
)

CATEGORY_COLORS: Dict[str, str] = {
    "Стриминг": "#e50914",
    "Музыка": "#1db954",
    "AI и разработка": "#10a37f",
    "Облако": "#0ea5e9",
    "Продуктивность": "#6366f1",
    "Фитнес": "#ec4899",
    "Новости": "#f59e0b",
    "Игры": "#8b5cf6",
    "Финансы": "#14b8a6",
    "Другое": "#64748b",
}

DEFAULT_BASE_CURRENCY: str = "RUB"
DEFAULT_MONTHLY_BUDGET: float = 15000.0
DEFAULT_EXCHANGE_RATES: Dict[str, float] = {
    "RUB": 1.0,
    "USD": 92.0,
    "EUR": 100.0,
}

WidgetType = Literal[
    "kpi_monthly",
    "kpi_yearly",
    "kpi_upcoming",
    "kpi_top_category",
    "category_chart",
    "forecast_chart",
    "upcoming_list",
]
WidgetWidth = Literal["compact", "medium", "half", "large", "wide"]
ForecastMode = Literal["actual_total", "normalized_total", "cumulative_total"]
ChartKind = Literal["bar", "line", "area"]

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_CURRENCY_CODE_RE = re.compile(r"^[A-Z]{2,6}$")


def default_color_for_category(category: str) -> str:
    return CATEGORY_COLORS.get(category, "#6366f1")


def validate_currency_code(value: str) -> str:
    cleaned = value.strip().upper()
    if not _CURRENCY_CODE_RE.match(cleaned):
        raise ValueError(
            "Код валюты должен содержать от 2 до 6 заглавных латинских букв"
        )
    return cleaned


def _validate_amount(value: float) -> float:
    num = float(value)
    if not math.isfinite(num) or num <= 0:
        raise ValueError("Сумма должна быть положительным числом")
    return round(num, 2)


def _validate_rate(value: float, label: str = "Курс") -> float:
    num = float(value)
    if not math.isfinite(num) or num <= 0:
        raise ValueError(f"{label} должен быть положительным числом")
    rounded = round(num, 6)
    if rounded <= 0:
        raise ValueError(f"{label} слишком мал (меньше 0.000001)")
    return rounded


def _validate_date_str(value: str) -> str:
    cleaned = value.strip()
    if not _DATE_RE.match(cleaned):
        raise ValueError("Дата должна быть в формате YYYY-MM-DD")
    try:
        date.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValueError("Некорректная календарная дата") from exc
    return cleaned


def _validate_hex_color(value: str) -> str:
    cleaned = value.strip().lower()
    if not _HEX_COLOR_RE.match(cleaned):
        raise ValueError("Цвет должен быть в формате #RRGGBB")
    return cleaned


def _validate_currency(value: str) -> str:
    return validate_currency_code(value)


def _validate_billing_cycle(value: str) -> str:
    cleaned = value.strip().lower()
    if cleaned not in BILLING_CYCLES:
        raise ValueError(
            f"Период оплаты должен быть одним из: {', '.join(BILLING_CYCLES)}"
        )
    return cleaned


def _validate_status(value: str) -> str:
    cleaned = value.strip().lower()
    if cleaned not in STATUSES:
        raise ValueError(f"Статус должен быть одним из: {', '.join(STATUSES)}")
    return cleaned


class SubscriptionCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(default="Другое", min_length=1, max_length=64)
    amount: float
    currency: Currency = "RUB"
    billing_cycle: BillingCycle = "monthly"
    next_billing_date: str
    status: SubscriptionStatus = "active"
    payment_method: str = Field(default="", max_length=100)
    color: Optional[str] = None
    icon: str = Field(default="", max_length=64)
    url: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=1000)
    auto_renew: bool = True

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Название не может быть пустым")
        return v.strip()

    @field_validator("category")
    @classmethod
    def check_category(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Категория не может быть пустой")
        return cleaned

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: float) -> float:
        return _validate_amount(v)

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Валюта должна быть строкой")
        return validate_currency_code(v)

    @field_validator("billing_cycle", mode="before")
    @classmethod
    def check_billing_cycle(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Период оплаты должен быть строкой")
        return _validate_billing_cycle(v)

    @field_validator("status", mode="before")
    @classmethod
    def check_status(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Статус должен быть строкой")
        return _validate_status(v)

    @field_validator("next_billing_date")
    @classmethod
    def check_next_billing_date(cls, v: str) -> str:
        return _validate_date_str(v)

    @field_validator("color")
    @classmethod
    def check_color(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v.strip() == "":
            return None
        return _validate_hex_color(v)

    @model_validator(mode="after")
    def assign_default_color(self) -> "SubscriptionCreate":
        if not self.color:
            self.color = default_color_for_category(self.category)
        return self


class SubscriptionUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    category: Optional[str] = Field(default=None, min_length=1, max_length=64)
    amount: Optional[float] = None
    currency: Optional[Currency] = None
    billing_cycle: Optional[BillingCycle] = None
    next_billing_date: Optional[str] = None
    status: Optional[SubscriptionStatus] = None
    payment_method: Optional[str] = Field(default=None, max_length=100)
    color: Optional[str] = None
    icon: Optional[str] = Field(default=None, max_length=64)
    url: Optional[str] = Field(default=None, max_length=500)
    notes: Optional[str] = Field(default=None, max_length=1000)
    auto_renew: Optional[bool] = None

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Optional[float]) -> Optional[float]:
        if v is None:
            return None
        return _validate_amount(v)

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Валюта должна быть строкой")
        return validate_currency_code(v)

    @field_validator("billing_cycle", mode="before")
    @classmethod
    def check_billing_cycle(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Период оплаты должен быть строкой")
        return _validate_billing_cycle(v)

    @field_validator("status", mode="before")
    @classmethod
    def check_status(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Статус должен быть строкой")
        return _validate_status(v)

    @field_validator("next_billing_date")
    @classmethod
    def check_next_billing_date(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_date_str(v)

    @field_validator("color")
    @classmethod
    def check_color(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_hex_color(v)

    @model_validator(mode="after")
    def disallow_explicit_nulls(self) -> "SubscriptionUpdate":
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"Поле '{field_name}' не может быть null")
        return self


class SubscriptionResponse(BaseModel):
    id: int
    name: str
    category: str
    amount: float
    currency: Currency
    billing_cycle: BillingCycle
    next_billing_date: str
    status: SubscriptionStatus
    payment_method: str
    color: str
    icon: str
    url: str
    notes: str
    auto_renew: bool
    monthly_equivalent: float
    yearly_equivalent: float
    amount_in_base: float
    days_until_billing: int
    created_at: str
    updated_at: str


class SubscriptionListResponse(BaseModel):
    items: List[SubscriptionResponse]
    total: int
    base_currency: Currency


class DeleteResponse(BaseModel):
    deleted: bool
    id: int


class CsvImportResponse(BaseModel):
    imported: int
    skipped: int
    errors: List[str]
    items: List[SubscriptionResponse]


class CurrencyCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    code: str
    name: str = Field(..., min_length=1, max_length=64)
    symbol: str = Field(..., min_length=1, max_length=8)
    rate_to_base: float
    is_manual: bool = False
    sort_order: int = 0

    @field_validator("code", mode="before")
    @classmethod
    def check_code(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Код валюты должен быть строкой")
        return validate_currency_code(v)

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Название валюты не может быть пустым")
        return cleaned

    @field_validator("symbol")
    @classmethod
    def check_symbol(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Символ валюты не может быть пустым")
        return cleaned

    @field_validator("rate_to_base")
    @classmethod
    def check_rate_to_base(cls, v: float) -> float:
        return _validate_rate(v, "Курс валюты")


class CurrencyUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    symbol: Optional[str] = Field(default=None, min_length=1, max_length=8)
    rate_to_base: Optional[float] = None
    is_manual: Optional[bool] = None
    sort_order: Optional[int] = None

    @field_validator("name")
    @classmethod
    def check_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Название валюты не может быть пустым")
        return cleaned

    @field_validator("symbol")
    @classmethod
    def check_symbol(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Символ валюты не может быть пустым")
        return cleaned

    @field_validator("rate_to_base")
    @classmethod
    def check_rate_to_base(cls, v: Optional[float]) -> Optional[float]:
        if v is None:
            return None
        return _validate_rate(v, "Курс валюты")

    @model_validator(mode="after")
    def disallow_explicit_nulls(self) -> "CurrencyUpdate":
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"Поле '{field_name}' не может быть null")
        return self


class CurrencyResponse(BaseModel):
    code: str
    name: str
    symbol: str
    rate_to_base: float
    is_manual: bool
    is_base: bool
    sort_order: int
    subscriptions_count: int
    templates_count: int
    created_at: str
    updated_at: str


class CurrencyListResponse(BaseModel):
    items: List[CurrencyResponse]
    base_currency: str
    rates_last_updated_at: str = ""
    rates_last_source: str = "manual"


class RatesRefreshRequest(BaseModel):
    override_manual: bool = False


class RatesRefreshResponse(BaseModel):
    source: str
    updated_at: str
    base_currency: str
    updated: List[str]
    skipped_manual: List[str]
    missing: List[str]
    currencies: List[CurrencyResponse]


class CurrencyRateLookupResponse(BaseModel):
    code: str
    base_currency: str
    rate_to_base: float
    source: str


class TemplateCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=120)
    category: str = Field(default="Другое", min_length=1, max_length=64)
    amount: float
    currency: Currency = "RUB"
    billing_cycle: BillingCycle = "monthly"
    color: Optional[str] = None
    icon: str = Field(default="layers", max_length=64)
    payment_method: str = Field(default="", max_length=100)
    url: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=1000)
    sort_order: int = 0

    @field_validator("name")
    @classmethod
    def check_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Название шаблона не может быть пустым")
        return cleaned

    @field_validator("category")
    @classmethod
    def check_category(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Категория не может быть пустой")
        return cleaned

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: float) -> float:
        return _validate_amount(v)

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Валюта должна быть строкой")
        return validate_currency_code(v)

    @field_validator("billing_cycle", mode="before")
    @classmethod
    def check_billing_cycle(cls, v: object) -> str:
        if not isinstance(v, str):
            raise ValueError("Период оплаты должен быть строкой")
        return _validate_billing_cycle(v)

    @field_validator("color")
    @classmethod
    def check_color(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v.strip() == "":
            return None
        return _validate_hex_color(v)

    @model_validator(mode="after")
    def assign_default_color(self) -> "TemplateCreate":
        if not self.color:
            self.color = "#0a84ff"
        return self


class TemplateUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    category: Optional[str] = Field(default=None, min_length=1, max_length=64)
    amount: Optional[float] = None
    currency: Optional[Currency] = None
    billing_cycle: Optional[BillingCycle] = None
    color: Optional[str] = None
    icon: Optional[str] = Field(default=None, max_length=64)
    payment_method: Optional[str] = Field(default=None, max_length=100)
    url: Optional[str] = Field(default=None, max_length=500)
    notes: Optional[str] = Field(default=None, max_length=1000)
    sort_order: Optional[int] = None

    @field_validator("amount")
    @classmethod
    def check_amount(cls, v: Optional[float]) -> Optional[float]:
        if v is None:
            return None
        return _validate_amount(v)

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Валюта должна быть строкой")
        return validate_currency_code(v)

    @field_validator("billing_cycle", mode="before")
    @classmethod
    def check_billing_cycle(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Период оплаты должен быть строкой")
        return _validate_billing_cycle(v)

    @field_validator("color")
    @classmethod
    def check_color(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_hex_color(v)

    @model_validator(mode="after")
    def disallow_explicit_nulls(self) -> "TemplateUpdate":
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"Поле '{field_name}' не может быть null")
        return self


class TemplateResponse(BaseModel):
    id: int
    name: str
    category: str
    amount: float
    currency: Currency
    billing_cycle: BillingCycle
    color: str
    icon: str
    payment_method: str
    url: str
    notes: str
    sort_order: int
    created_at: str
    updated_at: str


class TemplateListResponse(BaseModel):
    items: List[TemplateResponse]
    total: int


class DashboardWidgetSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    days: Optional[int] = Field(default=None, ge=1, le=365)
    forecast_mode: Optional[ForecastMode] = None
    chart_kind: Optional[ChartKind] = None


class DashboardWidgetConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    type: WidgetType
    title: Optional[str] = Field(default=None, max_length=80)
    visible: bool = True
    width: WidgetWidth = "compact"
    settings: DashboardWidgetSettings = Field(default_factory=DashboardWidgetSettings)


class DashboardLayoutResponse(BaseModel):
    widgets: List[DashboardWidgetConfig]
    updated_at: str = ""


class DashboardLayoutUpdate(BaseModel):
    widgets: List[DashboardWidgetConfig] = Field(..., min_length=1, max_length=20)

    @model_validator(mode="after")
    def ensure_unique_ids(self) -> "DashboardLayoutUpdate":
        seen = set()
        for widget in self.widgets:
            if widget.id in seen:
                raise ValueError(f"Повторяющийся идентификатор виджета: '{widget.id}'")
            seen.add(widget.id)
        return self


class SettingsResponse(BaseModel):
    base_currency: Currency
    monthly_budget: float
    exchange_rates: Dict[str, float]
    rates_last_updated_at: str = ""
    rates_last_source: str = "manual"


class SettingsUpdate(BaseModel):
    base_currency: Optional[Currency] = None
    monthly_budget: Optional[float] = None
    exchange_rates: Optional[Dict[str, float]] = None

    @field_validator("base_currency", mode="before")
    @classmethod
    def check_base_currency(cls, v: object) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Базовая валюта должна быть строкой")
        return validate_currency_code(v)

    @field_validator("monthly_budget")
    @classmethod
    def check_monthly_budget(cls, v: Optional[float]) -> Optional[float]:
        if v is None:
            return None
        num = float(v)
        if not math.isfinite(num) or num < 0:
            raise ValueError("Бюджет должен быть неотрицательным числом")
        return round(num, 2)

    @field_validator("exchange_rates")
    @classmethod
    def check_exchange_rates(
        cls, v: Optional[Dict[str, float]]
    ) -> Optional[Dict[str, float]]:
        if v is None:
            return None
        normalized: Dict[str, float] = {}
        for code, rate in v.items():
            cur = validate_currency_code(code)
            normalized[cur] = _validate_rate(rate, f"Курс для {cur}")
        return normalized

    @model_validator(mode="after")
    def disallow_explicit_nulls(self) -> "SettingsUpdate":
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"Поле '{field_name}' не может быть null")
        return self


class CategoryBreakdown(BaseModel):
    category: str
    monthly_amount: float
    yearly_amount: float
    share_pct: float
    count: int
    color: str


class TopCategory(BaseModel):
    category: str
    monthly_amount: float
    share_pct: float
    count: int
    color: str


class ForecastPoint(BaseModel):
    month: str
    label: str
    actual_total: float
    normalized_total: float
    cumulative_total: float
    charges_count: int


class DashboardSummary(BaseModel):
    base_currency: Currency
    monthly_total: float
    yearly_total: float
    monthly_budget: float
    budget_usage_pct: float
    active_count: int
    paused_count: int
    upcoming_7d_total: float
    upcoming_7d_count: int
    upcoming_7d_items: List[SubscriptionResponse]
    upcoming_30d_items: List[SubscriptionResponse]
    upcoming_90d_items: List[SubscriptionResponse]
    overdue_count: int = 0
    overdue_total: float = 0.0
    top_category: Optional[TopCategory] = None
    by_category: List[CategoryBreakdown]
    forecast_12m: List[ForecastPoint]


class PaymentHistoryResponse(BaseModel):
    id: int
    subscription_id: Optional[int] = None
    subscription_name: str
    category: str
    color: str
    icon: str
    amount: float
    currency: Currency
    converted_amount: float
    base_currency: Currency
    billing_date: str
    source: PaymentSource
    created_at: str


class PaymentMonthSummary(BaseModel):
    month: str
    label: str
    count: int
    total_converted: float


class PaymentHistoryListResponse(BaseModel):
    base_currency: Currency
    items: List[PaymentHistoryResponse]
    total_count: int
    total_converted: float
    months: List[PaymentMonthSummary]


class MarkPaidResponse(BaseModel):
    subscription: SubscriptionResponse
    payment: PaymentHistoryResponse
    created: bool


class HealthResponse(BaseModel):
    status: str
    db: str
    subscriptions_count: int


class DemoResetResponse(BaseModel):
    reset: bool
    subscriptions_count: int


def normalize_exchange_rates(
    raw: Optional[object], base_currency: str = DEFAULT_BASE_CURRENCY
) -> Dict[str, float]:
    rates = dict(DEFAULT_EXCHANGE_RATES)
    parsed = raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {}
    if isinstance(parsed, dict):
        for code, val in parsed.items():
            if not isinstance(code, str):
                continue
            try:
                cur = validate_currency_code(code)
                num = float(val)
                if math.isfinite(num) and num > 0:
                    rounded = round(num, 6)
                    if rounded > 0:
                        rates[cur] = rounded
            except (TypeError, ValueError):
                pass
    base = base_currency.strip().upper() if base_currency else DEFAULT_BASE_CURRENCY
    rates[base] = 1.0
    return rates
