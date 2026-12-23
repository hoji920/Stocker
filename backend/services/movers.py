"""'왜 움직였지?': 지금 등락률 + 시장·기초자산 등락 + 최근 뉴스로 찾은 이유. 큰 움직임 알림도 여기서 만든다."""
from __future__ import annotations

from backend.ai import movers
from backend.clients import macro
from backend.core.cache import TTLCache
from backend.core.config import Settings, market_of
from backend.core.errors import BadRequest
from backend.core.formatting import currency_of, price_formatter
from backend.domain import signals, underlying
from backend.services.market_data import MarketData


class MoversService:
    def __init__(self, settings: Settings, market: MarketData, cache: TTLCache):
        self.settings = settings
        self.market = market
        self.cache = cache

    def _market_change(self, market: str) -> float | None:
        try:
            return self.market.change_now(movers.MARKET_PROXY[market][0])[1]
        except Exception:
            return None

    def _underlying_change(self, u: dict) -> float | None:
        """기초자산의 전일 대비 %: 개별 주식이면 토스, 지수·코인·원자재면 매크로(yfinance)."""
        try:
            return self.market.change_now(u["quote"])[1] if u.get("quote_is_stock") else macro.change_pct(u["quote"])
        except Exception:
            return None

    def why_moved(self, symbol: str, price: float | None = None) -> dict:
        info, _, _ = self.market.load_stock(symbol)
        name, market = info.get("name", symbol), market_of(symbol)
        price, chg = self.market.change_now(symbol, price)
        u = underlying.resolve(symbol, info)                 # ETF 면 기초자산 (비트코인, 반도체, TSLA ...)
        items = movers.recent_news(self.settings, market, symbol, name, underlying=u)
        why = movers.explain(self.settings, symbol=symbol, name=name, market=market, change_pct=chg,
                             market_change_pct=self._market_change(market), items=items,
                             underlying=u, underlying_change_pct=self._underlying_change(u) if u else None)
        return {"symbol": symbol, "name": name, "price": price, "change_pct": round(chg, 2), **why}

    def why(self, symbol: str) -> dict:
        """화면의 '왜 움직였지?' 버튼 (5분 캐시)."""
        symbol = symbol.strip().upper()
        if not self.market.live:
            raise BadRequest("토스 API 키가 있어야 해요")
        return self.cache.get_or_set(f"why-manual:{symbol}", 300, lambda: self.why_moved(symbol))

    def move_alerts(self, symbol: str, price: float, seen) -> list[dict]:
        """관심종목이 전일 대비 ±ALERT_MOVE_PCT 단계를 새로 넘으면 → 뉴스로 이유를 찾아 알림 1개."""
        _, chg = self.market.change_now(symbol, price)
        step = movers.move_step(chg, self.settings.alert_move_pct)
        if step < 1:
            return []
        day = signals.market_today(market_of(symbol))
        if seen(movers.move_event_key(symbol, chg, step, day)):
            return []
        why = self.cache.get_or_set(f"why:{symbol}:{step}:{chg > 0}", 600, lambda: self.why_moved(symbol, price))
        info, _, _ = self.market.load_stock(symbol)
        return [movers.event(symbol, why["name"], chg, step, day, why, price_formatter(currency_of(info, symbol))(price))]
