from __future__ import annotations

import math
import time
from typing import Dict, Tuple

import httpx

PRIMARY_SOURCE_NAME = "open.er-api.com"
FALLBACK_SOURCE_NAME = "fawazahmed0/currency-api"

PRIMARY_URL_TEMPLATE = "https://open.er-api.com/v6/latest/{base}"
FALLBACK_URL_TEMPLATE = (
    "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/{base}.json"
)

_CACHE_TTL_SECONDS = 120.0
_RATES_CACHE: Dict[str, Tuple[float, str, Dict[str, float]]] = {}


def clear_rates_cache() -> None:
    _RATES_CACHE.clear()


class FxFetchError(RuntimeError):
    """Raised when all FX rate providers fail."""


def _invert_rates_map(raw_rates: Dict[str, object], base_code: str) -> Dict[str, float]:
    converted: Dict[str, float] = {base_code: 1.0}
    for code, raw_val in raw_rates.items():
        if not isinstance(code, str):
            continue
        cur = code.strip().upper()
        if not cur or cur == base_code:
            continue
        try:
            r = float(raw_val)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            continue
        if not math.isfinite(r) or r <= 0:
            continue
        rate_to_base = round(1.0 / r, 6)
        if not math.isfinite(rate_to_base) or rate_to_base <= 0:
            continue
        converted[cur] = rate_to_base
    return converted


def _fetch_from_open_er_api(base_code: str, timeout: float) -> Dict[str, float]:
    url = PRIMARY_URL_TEMPLATE.format(base=base_code)
    resp = httpx.get(url, timeout=timeout, follow_redirects=True)
    resp.raise_for_status()
    data = resp.json()
    if not isinstance(data, dict) or data.get("result") != "success":
        raise ValueError("open.er-api.com returned non-success result")
    raw_rates = data.get("rates")
    if not isinstance(raw_rates, dict) or not raw_rates:
        raise ValueError("open.er-api.com returned empty rates")
    return _invert_rates_map(raw_rates, base_code)


def _fetch_from_fawazahmed0(base_code: str, timeout: float) -> Dict[str, float]:
    base_lower = base_code.lower()
    url = FALLBACK_URL_TEMPLATE.format(base=base_lower)
    resp = httpx.get(url, timeout=timeout, follow_redirects=True)
    resp.raise_for_status()
    data = resp.json()
    if not isinstance(data, dict):
        raise ValueError("fawazahmed0 API returned invalid JSON")
    raw_rates = data.get(base_lower)
    if not isinstance(raw_rates, dict) or not raw_rates:
        raise ValueError("fawazahmed0 API returned empty rates")
    return _invert_rates_map(raw_rates, base_code)


def fetch_latest_rates(
    base_currency: str, timeout: float = 8.0, use_cache: bool = False
) -> Tuple[str, Dict[str, float]]:
    base_code = base_currency.strip().upper()

    if use_cache:
        cached = _RATES_CACHE.get(base_code)
        if cached is not None:
            cached_at, cached_source, cached_rates = cached
            if time.monotonic() - cached_at < _CACHE_TTL_SECONDS:
                return cached_source, dict(cached_rates)

    errors = []

    try:
        rates = _fetch_from_open_er_api(base_code, timeout)
        _RATES_CACHE[base_code] = (time.monotonic(), PRIMARY_SOURCE_NAME, dict(rates))
        return PRIMARY_SOURCE_NAME, rates
    except Exception as exc:
        errors.append(f"{PRIMARY_SOURCE_NAME}: {exc}")

    try:
        rates = _fetch_from_fawazahmed0(base_code, timeout)
        _RATES_CACHE[base_code] = (time.monotonic(), FALLBACK_SOURCE_NAME, dict(rates))
        return FALLBACK_SOURCE_NAME, rates
    except Exception as exc:
        errors.append(f"{FALLBACK_SOURCE_NAME}: {exc}")

    raise FxFetchError(
        "Не удалось загрузить актуальные курсы валют ни из одного источника "
        f"({'; '.join(errors)})"
    )
