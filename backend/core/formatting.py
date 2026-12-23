"""가격 표기와 통화."""
from __future__ import annotations
from typing import Callable

from backend.core.config import market_of

Formatter = Callable[[float], str]

MACRO_CURRENCY = {"pt": "PT", "pct": "PCT", "usd": "USD", "krw": "KRW"}


def price_formatter(currency: str) -> Formatter:
    if currency == "KRW":
        return lambda p: f"{p:,.0f}원"
    if currency == "PT":                      # 지수 포인트
        return lambda p: f"{p:,.2f}"
    if currency == "PCT":                     # 금리
        return lambda p: f"{p:.3f}%"
    return lambda p: f"${p:,.2f}"


def currency_of(info: dict, symbol: str) -> str:
    return info.get("currency", "KRW" if market_of(symbol) == "KR" else "USD")
